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
  const res = { clearCookie: jest.fn() } as unknown as Response;
  const authService = new AuthService(
    jwt,
    {} as TenantDatabaseService,
    {} as ConfigService,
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
    const a = jwt.decode<{ jti: string }>(authService.generateToken(user, 1));
    const b = jwt.decode<{ jti: string }>(authService.generateToken(user, 1));
    expect(a.jti).not.toEqual(b.jti);
    expect(typeof a.jti).toBe('string');
  });
});
