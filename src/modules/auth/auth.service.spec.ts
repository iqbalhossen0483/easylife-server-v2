// import { UnauthorizedException } from '@nestjs/common';
// import { ConfigService } from '@nestjs/config';
// import { JwtService } from '@nestjs/jwt';
// import { Test, TestingModule } from '@nestjs/testing';
// import { AuthController } from './auth.controller';
// import { AuthService } from './auth.service';

// describe('AuthController', () => {
//   let controller: AuthController;

//   const mockJwt = {
//     sign: jest.fn().mockReturnValue('mock-token'),
//   };

//   const mockConfig = {
//     get: jest.fn().mockReturnValue('development'),
//   };

//   const mockTenantDb = {
//     getRepository: jest.fn().mockReturnValue({
//       findOne: jest.fn(),
//     }),
//     getDataDatabase: jest.fn().mockResolvedValue({ id: 1 }),
//     getTenantId: jest.fn().mockReturnValue(1),
//     getCurrentUserId: jest.fn().mockReturnValue(1),
//   };

//   beforeEach(async () => {
//     const module: TestingModule = await Test.createTestingModule({
//       controllers: [AuthController],
//       providers: [
//         AuthService,
//         {
//           provide: JwtService,
//           useValue: mockJwt,
//         },
//         {
//           provide: ConfigService,
//           useValue: mockConfig,
//         },
//         {
//           provide: 'TENANT_DB', // change if your token differs
//           useValue: mockTenantDb,
//         },
//       ],
//     }).compile();

//     controller = module.get<AuthController>(AuthController);
//   });

//   afterEach(() => {
//     jest.clearAllMocks();
//   });

//   describe('login', () => {
//     it('should login user', async () => {
//       const mockRes = { cookie: jest.fn() } as any;

//       const repo = mockTenantDb.getRepository();
//       repo.findOne.mockResolvedValue({
//         id: 1,
//         phone: '01853860483',
//         password: 'hashed',
//         designation: 'admin',
//       });

//       const result = await controller.login(
//         { phone: '01853860483', password: 'Iqbal0483' },
//         mockRes,
//       );

//       expect(result.success).toBe(true);
//       expect(mockRes.cookie).toHaveBeenCalled();
//     });

//     it('should throw unauthorized', async () => {
//       const mockRes = { cookie: jest.fn() } as any;

//       const repo = mockTenantDb.getRepository();
//       repo.findOne.mockResolvedValue(null);

//       await expect(
//         controller.login({ phone: '000', password: 'wrong' }, mockRes),
//       ).rejects.toThrow(UnauthorizedException);
//     });
//   });

//   describe('getProfile', () => {
//     it('should return profile', async () => {
//       const mockRes = { cookie: jest.fn() } as any;

//       const repo = mockTenantDb.getRepository();
//       repo.findOne.mockResolvedValue({
//         id: 1,
//         phone: '01853860483',
//       });

//       const result = await controller.getProfile(mockRes);

//       expect(result.success).toBe(true);
//     });
//   });

//   describe('logout', () => {
//     it('should clear cookie', () => {
//       expect(result.success).toBe(true);
//       expect(mockRes.clearCookie).toHaveBeenCalledWith('token');
//     });
//   });
// });

// ---------------------------------------------------------------------------
// Token revocation (logout blacklist)
// ---------------------------------------------------------------------------
import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { AuthGaurd, blacklistKey } from '@/guards/AuthGaurd';
import { RedisService } from '@/services/redis.service';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import Redis from 'ioredis';
import { AuthService } from './auth.service';

describe('token revocation', () => {
  const jwt = new JwtService({ secret: 'test-secret' });
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
    set: jest.fn((k: string, v: string) => {
      store.set(k, v);
      return Promise.resolve('OK');
    }),
  };
  const res = {
    clearCookie: jest.fn(),
    cookie: jest.fn(),
  } as unknown as Response;
  const config = {
    get: (key: string) => ({ JWT_REFRESH_SECRET: 'refresh-secret' })[key],
  } as unknown as ConfigService;

  // In-memory users table holding the refresh-token hash.
  const users = new Map<number, { id: number; refresh_token: string | null }>();
  const userRepo = {
    update: jest.fn((id: number, data: { refresh_token: string | null }) => {
      const u = users.get(id) ?? { id, refresh_token: null };
      users.set(id, { ...u, ...data });
      return Promise.resolve();
    }),
    createQueryBuilder: () => {
      let id = 0;
      const qb = {
        addSelect: () => qb,
        where: (_: string, p: { id: number }) => {
          id = p.id;
          return qb;
        },
        getOne: () =>
          Promise.resolve(
            users.has(id)
              ? { phone: 'p', designation: 'admin', ...users.get(id) }
              : null,
          ),
      };
      return qb;
    },
  };
  let headerTenant = 7;
  const tenantDb = {
    getRepository: () => Promise.resolve(userRepo),
    getTenantId: () => headerTenant,
  } as unknown as TenantDatabaseService;

  const authService = new AuthService(
    jwt,
    tenantDb,
    config,
    redis as unknown as RedisService,
  );
  const guard = new AuthGaurd(jwt, redis as unknown as Redis);

  const contextFor = (authorization: string) => {
    const request = { headers: { authorization }, cookies: {} } as Record<
      string,
      unknown
    >;
    return {
      request,
      ctx: {
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext,
    };
  };

  const issue = (tenantId: number, jti: string) =>
    jwt.sign(
      { sub: 1, tenantId, phone: '01700000000', designation: 'admin', jti },
      { expiresIn: '1h' },
    );

  beforeEach(() => {
    store.clear();
    users.clear();
    users.set(1, { id: 1, refresh_token: null });
    headerTenant = 7;
    jest.clearAllMocks();
  });

  it('accepts a valid token (case-insensitive Bearer scheme)', async () => {
    const { ctx, request } = contextFor(`bearer ${issue(7, 'a')}`);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.tenantId).toBe(7);
  });

  it('rejects a token after logout on every guarded route', async () => {
    const token = issue(7, 'a');
    await authService.logout(res, token);

    expect(redis.set).toHaveBeenCalledWith(
      blacklistKey(7, 'a'),
      '1',
      expect.any(Number),
    );
    const ttl = (redis.set.mock.calls[0] as unknown[])[2] as number;
    expect(ttl).toBeGreaterThanOrEqual(1);

    await expect(
      guard.canActivate(contextFor(`Bearer ${token}`).ctx),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("does not revoke another tenant's token with the same jti", async () => {
    await authService.logout(res, issue(7, 'same'));
    await expect(
      guard.canActivate(contextFor(`Bearer ${issue(8, 'same')}`).ctx),
    ).resolves.toBe(true);
  });

  it('issues a unique random jti per login', () => {
    const user = { id: 1, phone: 'p', designation: 'admin' } as never;
    const a = jwt.decode<{ jti: string }>(
      authService.generateAccessToken(user, 1),
    );
    const b = jwt.decode<{ jti: string }>(
      authService.generateAccessToken(user, 1),
    );
    expect(a.jti).not.toEqual(b.jti);
    expect(typeof a.jti).toBe('string');
  });

  describe('refresh tokens', () => {
    const user = { id: 1, phone: 'p', designation: 'admin' } as never;

    const loginPair = async () => {
      const refreshToken = authService.generateRefreshToken(user, 7);
      await userRepo.update(1, {
        refresh_token: authService.hashToken(refreshToken),
      });
      return refreshToken;
    };

    it('rejects a refresh token on guarded routes', async () => {
      const refreshToken = authService.generateRefreshToken(user, 7);
      await expect(
        guard.canActivate(contextFor(`Bearer ${refreshToken}`).ctx),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an access token on refresh', async () => {
      await expect(authService.refresh(issue(7, 'a'), res)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejects a missing token', async () => {
      await expect(authService.refresh(undefined, res)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rotates the pair and stores the new hash', async () => {
      const old = await loginPair();
      const result = await authService.refresh(old, res);

      expect(result.data.refreshToken).not.toEqual(old);
      expect(users.get(1)?.refresh_token).toBe(
        authService.hashToken(result.data.refreshToken),
      );
      await expect(
        guard.canActivate(contextFor(`Bearer ${result.data.accessToken}`).ctx),
      ).resolves.toBe(true);
    });

    it('revokes the session when an old refresh token is reused', async () => {
      const old = await loginPair();
      await authService.refresh(old, res);

      await expect(authService.refresh(old, res)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(users.get(1)?.refresh_token).toBeNull();
    });

    it("rejects a refresh token from another tenant's header", async () => {
      const token = await loginPair();
      headerTenant = 8;
      await expect(authService.refresh(token, res)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('logout clears the stored refresh token', async () => {
      await loginPair();
      await authService.logout(res, issue(7, 'x'));
      expect(users.get(1)?.refresh_token).toBeNull();
    });
  });
});
