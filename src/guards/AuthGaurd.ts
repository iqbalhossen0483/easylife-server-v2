import { REDIS_CLIENT } from '@/configs/redis.config.module';
import { JWT_Payload } from '@/types/common';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import Redis from 'ioredis';

export const blacklistKey = (tenantId: number, jti: string | number) =>
  `blacklist:${tenantId}:${jti}`;

@Injectable()
export class AuthGaurd implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  private extractToken(request: Request): string | undefined {
    const [scheme, value] = (request.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() === 'bearer' && value) return value;
    // `token` is the pre-refresh-token cookie name, kept during transition.
    return (request.cookies?.accessToken ?? request.cookies?.token) as
      | string
      | undefined;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractToken(request);

    if (!token) {
      throw new UnauthorizedException('Authentication failed');
    }

    let user: JWT_Payload;
    try {
      user = await this.jwtService.verifyAsync<JWT_Payload>(token);
    } catch {
      throw new UnauthorizedException('Authentication failed');
    }

    // Tokens revoked by logout stay blacklisted until they expire.
    let revoked: string | null;
    try {
      revoked = await this.redis.get(blacklistKey(user.tenantId, user.jti));
    } catch {
      throw new ServiceUnavailableException('Please try again shortly');
    }
    if (revoked) {
      throw new UnauthorizedException('Authentication failed');
    }

    request.user = user;
    request.tenantId = user.tenantId;
    request.accessToken = token;
    return true;
  }
}
