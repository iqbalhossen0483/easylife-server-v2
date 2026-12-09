import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { Designation } from '@/entites/user.entity';
import { ForbiddenException } from '@nestjs/common';
import { AuthGaurd } from '@/guards/AuthGaurd';
import { RoleGaurd } from '@/guards/RoleGaurd';
import { JWT_Payload } from '@/types/common';
import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;

  const mockUsersService = {
    createUser: jest.fn(),
    getSingleUser: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    })
      .overrideGuard(AuthGaurd)
      .useValue({ canActivate: () => true })
      .overrideGuard(RoleGaurd)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<UsersController>(UsersController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create user from controller', async () => {
    mockUsersService.createUser.mockResolvedValue({
      success: true,
      message: 'User created',
    });

    const dto = {
      name: 'Iqbal',
      phone: '01700000000',
      password: '123456',
      address: 'Dhaka',
      designation: Designation.SALES_MAN,
    };
    const mockUser: JWT_Payload = {
      designation: Designation.SALES_MAN,
      sub: 1,
      phone: '01700000000',
      tenantId: 1,
      jti: 'test-jti',
    };
    const mockFile = {
      fieldname: 'profile',
      originalname: 'avatar.png',
      encoding: '7bit',
      mimetype: 'image/png',
      size: 1024,
      filename: 'avatar-123.png',
      path: '/uploads/avatar-123.png',
    } as Express.Multer.File;

    const result = await controller.create(dto, mockUser, mockFile);

    expect(result.success).toBe(true);
  });
});

describe('UsersService: role rank rules', () => {
  const users: Record<number, { id: number; designation: Designation }> = {
    1: { id: 1, designation: Designation.SUPER_ADMIN },
    2: { id: 2, designation: Designation.ADMIN },
    3: { id: 3, designation: Designation.SALES_MAN },
    4: { id: 4, designation: Designation.ADMIN },
  };
  const repo = {
    findOne: jest.fn(({ where }: { where: { id?: number; phone?: string } }) =>
      Promise.resolve(where.id ? (users[where.id] ?? null) : null),
    ),
    update: jest.fn(),
    softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const tenantDb = {
    getRepository: jest.fn().mockResolvedValue(repo),
    updateTenantCount: jest.fn(),
    getDataDatabase: jest
      .fn()
      .mockResolvedValue({ current_user: 1, max_user: 10 }),
  };
  const service = new UsersService(
    tenantDb as unknown as TenantDatabaseService,
  );

  afterEach(() => jest.clearAllMocks());

  it('stops an admin from promoting themselves to super_admin', async () => {
    await expect(
      service.updateUser(2, { designation: Designation.SUPER_ADMIN }, 2),
    ).rejects.toThrow(ForbiddenException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("stops an admin from changing the super_admin's password", async () => {
    await expect(service.updateUser(1, { password: 'x' }, 2)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('stops an admin from managing another admin', async () => {
    await expect(service.softDeleteUser(4, 2)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('stops an admin from creating a super_admin', async () => {
    await expect(
      service.createUser(
        {
          name: 'x',
          phone: '01700000009',
          password: 'secret',
          address: 'Dhaka',
          designation: Designation.SUPER_ADMIN,
        },
        2,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('stops users from deleting themselves', async () => {
    await expect(service.softDeleteUser(2, 2)).rejects.toThrow(
      'cannot delete your own account',
    );
  });

  it('enforces the tenant max_user limit', async () => {
    tenantDb.getDataDatabase.mockResolvedValueOnce({
      current_user: 10,
      max_user: 10,
    });
    await expect(
      service.createUser(
        {
          name: 'x',
          phone: '01700000009',
          password: 'secret',
          address: 'Dhaka',
          designation: Designation.SALES_MAN,
        },
        2,
      ),
    ).rejects.toThrow('Maximum user limit reached');
  });

  it('lets an admin manage a sales man', async () => {
    const result = await service.updateUser(3, { name: 'New name' }, 2);
    expect(result.success).toBe(true);
    expect(repo.update).toHaveBeenCalledWith({ id: 3 }, { name: 'New name' });
  });
});
