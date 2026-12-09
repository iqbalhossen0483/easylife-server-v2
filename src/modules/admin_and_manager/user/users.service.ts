import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { Designation, UserEntity } from '@/entites/user.entity';
import { API_Meta } from '@/types/common';
import { clampLimit, deleteFile } from '@/utils/file.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { FindOptionsWhere, ILike } from 'typeorm';
import { CreateUserDto, getAllUserDto, UpdateUserDto } from './user.dto';

/** Higher number = more privileged. Users may only manage users ranked below them. */
const RANK: Record<Designation, number> = {
  [Designation.SALES_MAN]: 0,
  [Designation.STORE_MANAGER]: 1,
  [Designation.ADMIN]: 2,
  [Designation.SUPER_ADMIN]: 3,
};

@Injectable()
export class UsersService {
  constructor(private readonly tenantDatabaseService: TenantDatabaseService) {}

  private async getUser(condition: FindOptionsWhere<UserEntity>) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({ where: condition });

    return user;
  }

  /** The acting user, read from the DB so a stale token can't carry an old role. */
  private async getActor(actorId: number) {
    const actor = await this.getUser({ id: actorId });
    if (!actor) throw new ForbiddenException('Not allowed');
    return actor;
  }

  private assertCanAssign(actor: UserEntity, designation: Designation) {
    if (RANK[designation] >= RANK[actor.designation]) {
      throw new ForbiddenException(
        'You cannot assign a role equal to or above your own',
      );
    }
  }

  private assertCanManage(actor: UserEntity, target: UserEntity) {
    if (RANK[target.designation] >= RANK[actor.designation]) {
      throw new ForbiddenException(
        'You cannot manage a user with a role equal to or above your own',
      );
    }
  }

  private hashPass(password: string): string {
    return bcrypt.hashSync(password, 10);
  }

  async createUser(payload: CreateUserDto, currentUserId: number) {
    const actor = await this.getActor(currentUserId);
    this.assertCanAssign(actor, payload.designation);

    const user = await this.getUser({ phone: payload.phone });
    if (user) {
      throw new ConflictException('User already exists');
    }

    const dbInfo = await this.tenantDatabaseService.getDataDatabase();
    if (dbInfo.current_user >= dbInfo.max_user) {
      throw new ConflictException('Maximum user limit reached');
    }

    const hashPassword = this.hashPass(payload.password);
    payload.password = hashPassword;

    const qr = await this.tenantDatabaseService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const userRepo = qr.manager.getRepository(UserEntity);
      const newUser = userRepo.create({
        ...payload,
        created_by: { id: currentUserId } as UserEntity,
      });
      await userRepo.save(newUser);

      // Increment tenant user count
      await this.tenantDatabaseService.updateTenantCount('current_user', true);

      await qr.commitTransaction();

      const { password, created_by, ...rest } = newUser;

      return {
        success: true,
        message: 'User created successfully',
        data: rest,
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async getAllUser({ page = 1, limit = 10, search }: getAllUserDto) {
    limit = clampLimit(limit);
    const skip = (page - 1) * limit;

    const query: FindOptionsWhere<UserEntity>[] = [];
    if (search) {
      query.push({ name: ILike(`%${search}%`) });
      query.push({ phone: ILike(`%${search}%`) });
    }
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const users = await userRepo.find({
      where: query,
      relations: { created_by: true },
      select: {
        id: true,
        phone: true,
        name: true,
        address: true,
        designation: true,
        profile: true,
        have_money: true,
        debt: true,
        total_sale: true,
        due_sale: true,
        due_collection: true,
        delivered_order: true,
        created_at: true,
        created_by: {
          id: true,
          name: true,
        },
      },
      order: { created_at: 'DESC' },
      take: limit,
      skip,
    });

    const total = await userRepo.count({
      where: query,
    });

    const meta: API_Meta = {
      total,
      limit,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    };
    return {
      success: true,
      message: 'Users fetched successfully',
      data: users,
      meta,
    };
  }

  async getSingleUser(userId: number) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({
      where: { id: userId },
      relations: { created_by: true },
      select: {
        created_by: {
          id: true,
          name: true,
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const { password, ...rest } = user;

    return {
      success: true,
      message: 'User fetched successfully',
      data: rest,
    };
  }

  async updateUser(userId: number, payload: UpdateUserDto, actorId: number) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const actor = await this.getActor(actorId);
    const isSelf = user.id === actor.id;
    if (!isSelf) this.assertCanManage(actor, user);
    if (payload.designation && payload.designation !== user.designation) {
      if (isSelf) {
        throw new ForbiddenException('You cannot change your own role');
      }
      this.assertCanAssign(actor, payload.designation);
    }

    if (payload.phone) {
      const existing = await this.getUser({ phone: payload.phone });
      if (existing && existing.id !== userId) {
        throw new ConflictException('Phone number already in use');
      }
    }

    if (payload.password) {
      payload.password = this.hashPass(payload.password);
    }

    // Delete old profile image if new one is uploaded
    if (payload.profile && user.profile) {
      await deleteFile(user.profile);
    }

    await userRepo.update({ id: userId }, payload);

    return {
      success: true,
      message: 'User updated successfully',
    };
  }

  async softDeleteUser(userId: number, actorId: number) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }
    this.assertCanManage(await this.getActor(actorId), user);

    const deletedUserResult = await userRepo.softDelete({ id: userId });

    if (deletedUserResult.affected === 0) {
      throw new NotImplementedException('Something went wrong');
    }

    // Decrement tenant user count
    await this.tenantDatabaseService.updateTenantCount('current_user', false);

    return {
      success: true,
      message: 'User deleted successfully',
    };
  }
}
