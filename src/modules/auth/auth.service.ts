import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { UserEntity } from '@/entites/user.entity';
import { blacklistKey } from '@/guards/AuthGaurd';
import { RedisService } from '@/services/redis.service';
import { JWT_Payload, JWT_RefreshPayload } from '@/types/common';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import type { CookieOptions, Response } from 'express';
import { FindOptionsWhere } from 'typeorm';
import { LoginDto } from './auth.dto';

const ACCESS_COOKIE = 'accessToken';
const REFRESH_COOKIE = 'refreshToken';
const ACCESS_MAX_AGE = 1000 * 60 * 60; // 1h
const REFRESH_MAX_AGE = 1000 * 60 * 60 * 24 * 7; // 7d

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly tenantDatabaseService: TenantDatabaseService,
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {}

  private get refreshSecret(): string {
    const secret = this.configService.get<string>('JWT_REFRESH_SECRET');
    if (!secret) {
      throw new Error('JWT_REFRESH_SECRET is not configured');
    }
    return secret;
  }

  generateAccessToken(user: UserEntity, tenantId: number) {
    return this.jwtService.sign<JWT_Payload>({
      sub: user.id,
      tenantId: tenantId,
      phone: user.phone,
      designation: user.designation,
      jti: randomUUID(),
    });
  }

  generateRefreshToken(user: UserEntity, tenantId: number) {
    return this.jwtService.sign<JWT_RefreshPayload>(
      { sub: user.id, tenantId, jti: randomUUID() },
      {
        secret: this.refreshSecret,
        expiresIn:
          this.configService.get<JwtSignOptions['expiresIn']>(
            'JWT_REFRESH_EXPIRATION',
          ) ?? '7d',
      },
    );
  }

  hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.configService.get('NODE_ENV') === 'production',
      sameSite: 'lax',
    };
  }

  // The refresh cookie is only sent to /auth routes (refresh, logout).
  private refreshCookiePath() {
    const prefix = this.configService.get<string>('API_PREFIX') ?? '/api';
    return `${prefix.replace(/\/$/, '')}/auth`;
  }

  setCookies(res: Response, accessToken: string, refreshToken?: string) {
    res.cookie(ACCESS_COOKIE, accessToken, {
      ...this.cookieOptions(),
      maxAge: ACCESS_MAX_AGE,
    });
    if (refreshToken) {
      res.cookie(REFRESH_COOKIE, refreshToken, {
        ...this.cookieOptions(),
        path: this.refreshCookiePath(),
        maxAge: REFRESH_MAX_AGE,
      });
    }
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, this.cookieOptions());
    res.clearCookie(REFRESH_COOKIE, {
      ...this.cookieOptions(),
      path: this.refreshCookiePath(),
    });
  }

  private async issueTokenPair(
    user: UserEntity,
    tenantId: number,
    res: Response,
  ) {
    const accessToken = this.generateAccessToken(user, tenantId);
    const refreshToken = this.generateRefreshToken(user, tenantId);

    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    await userRepo.update(user.id, {
      refresh_token: this.hashToken(refreshToken),
    });

    this.setCookies(res, accessToken, refreshToken);
    return { accessToken, refreshToken };
  }

  private async getUser(condition: FindOptionsWhere<UserEntity>) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({ where: condition });

    if (!user) {
      throw new UnauthorizedException('Authentication failed');
    }

    return user;
  }

  async login(payload: LoginDto, res: Response) {
    const { password, phone } = payload;

    const tenantId = this.tenantDatabaseService.getTenantId();

    const user = await this.getUser({ phone });

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      throw new UnauthorizedException('Authentication failed');
    }

    const tokens = await this.issueTokenPair(user, tenantId, res);

    return {
      success: true,
      message: 'Login successful',
      data: tokens,
    };
  }

  async refresh(refreshToken: string | undefined, res: Response) {
    if (!refreshToken) {
      throw new UnauthorizedException('Authentication failed');
    }

    let payload: JWT_RefreshPayload;
    try {
      payload = await this.jwtService.verifyAsync<JWT_RefreshPayload>(
        refreshToken,
        { secret: this.refreshSecret },
      );
    } catch {
      throw new UnauthorizedException('Authentication failed');
    }

    const tenantId = this.tenantDatabaseService.getTenantId();
    if (payload.tenantId !== tenantId) {
      throw new UnauthorizedException('Authentication failed');
    }

    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo
      .createQueryBuilder('user')
      .addSelect('user.refresh_token')
      .where('user.id = :id', { id: payload.sub })
      .getOne();

    if (!user) {
      throw new UnauthorizedException('Authentication failed');
    }

    const presented = Buffer.from(this.hashToken(refreshToken));
    const stored = Buffer.from(user.refresh_token ?? '');
    if (
      stored.length !== presented.length ||
      !timingSafeEqual(stored, presented)
    ) {
      await userRepo.update(user.id, { refresh_token: null });
      this.clearCookies(res);
      throw new UnauthorizedException('Authentication failed');
    }

    const tokens = await this.issueTokenPair(user, tenantId, res);

    return {
      success: true,
      message: 'Token refreshed',
      data: tokens,
    };
  }

  private async logoutToken(token: string) {
    const decode = this.jwtService.decode<JWT_Payload>(token);
    if (decode?.exp && decode.jti) {
      const now = Math.floor(Date.now() / 1000);
      // EX must be >= 1; a token at its expiry boundary still gets blacklisted.
      const remainingTime = Math.max(1, decode.exp - now);
      await this.redisService.set(
        blacklistKey(decode.tenantId, decode.jti),
        '1',
        remainingTime,
      );
    }
    return decode;
  }

  async logout(res: Response, token: string) {
    const decode = await this.logoutToken(token);

    // Revoke the stored refresh token.
    if (decode?.sub) {
      const userRepo =
        await this.tenantDatabaseService.getRepository(UserEntity);
      await userRepo.update(decode.sub, { refresh_token: null });
    }

    this.clearCookies(res);
    return {
      success: true,
      message: 'Logout successful',
    };
  }

  async getProfile() {
    const database = await this.tenantDatabaseService.getDataDatabase();
    const currentUserId = this.tenantDatabaseService.getCurrentUserId();

    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({
      where: { id: currentUserId },
      relations: { created_by: true, targets: true, notes: true },
      select: {
        created_by: {
          id: true,
          name: true,
          phone: true,
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Authentication failed');
    }

    const { password: _, ...rest } = user;

    return {
      success: true,
      message: 'Login successful',
      data: {
        user: rest,
        database,
      },
    };
  }
}
