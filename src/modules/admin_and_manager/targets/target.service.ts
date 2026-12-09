import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { PendingCommissionEntity } from '@/entites/pending_commission.entity';
import { CommissionStatus, Target } from '@/entites/target.entity';
import { UserEntity } from '@/entites/user.entity';
import { NotificationService } from '@/services/notification.service';
import { API_Meta } from '@/types/common';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import moment from 'moment';
import { FindOptionsWhere, In } from 'typeorm';
import { CreateTargetDto, GetTargetDto, UpdateTargetDto } from './target.dto';

/** commission_percentage is a percentage (validated 0-100), not a fraction. */
export const commissionFor = (amount: number, percentage: number) =>
  Math.round(Number(amount) * Number(percentage)) / 100;

@Injectable()
export class TargetService {
  constructor(
    private readonly tenantDatabaseService: TenantDatabaseService,
    private readonly notificationService: NotificationService,
  ) {}

  private async getUser(condition: FindOptionsWhere<UserEntity>) {
    const userRepo = await this.tenantDatabaseService.getRepository(UserEntity);
    const user = await userRepo.findOne({
      where: condition,
      relations: { created_by: true },
    });

    return user;
  }

  async createUserTarget(payload: CreateTargetDto, currentUserId: number) {
    const targetRepo = await this.tenantDatabaseService.getRepository(Target);

    const user = await this.getUser({ id: payload.userId });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // check is user already has a pending or running target
    const isExist = await targetRepo.findOne({
      where: {
        user: { id: payload.userId },
        status: In([CommissionStatus.PENDING, CommissionStatus.RUNNING]),
      },
    });

    if (isExist) {
      throw new ConflictException(
        'User already has a pending or running target',
      );
    }

    const startDate = moment(payload.start_date, 'YYYY-MM-DD');
    const endDate = moment(payload.end_date, 'YYYY-MM-DD');

    if (startDate.isAfter(endDate)) {
      throw new BadRequestException('Start date must be before end date');
    }

    payload.start_date = startDate.toDate();
    payload.end_date = endDate.endOf('day').toDate();

    const today = moment().startOf('day').toDate();
    const target = targetRepo.create(payload);
    if (payload.start_date.getTime() < today.getTime()) {
      target.status = CommissionStatus.RUNNING;
    }

    target.commission_amount = commissionFor(
      payload.targeted_amnt,
      payload.commission_percentage,
    );

    target.user = user;
    target.created_by = { id: currentUserId } as UserEntity;

    await targetRepo.save(target);

    const { user: _, ...rest } = target;

    if (user.push_token) {
      await this.notificationService.sendNotification({
        tokens: [String(user.push_token)],
        title: 'New Performance Target Assigned',
        body: `A new performance target has been assigned to you.`,
        data: { targetId: target.id },
      });
    }

    return {
      success: true,
      message: 'Target created successfully',
      data: rest,
    };
  }

  async updateUserCommissionTarget(
    targetCommissionId: number,
    payload: UpdateTargetDto,
  ) {
    const targetRepo = await this.tenantDatabaseService.getRepository(Target);

    const target = await targetRepo.findOne({
      where: { id: targetCommissionId },
      relations: { user: true },
    });
    if (!target) {
      throw new NotFoundException('Target not found');
    }
    if (!target.user) {
      throw new NotFoundException('User not found');
    }
    const targetUser = await this.getUser({ id: target.user.id });
    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    if (target.status === CommissionStatus.ACHIVED) {
      throw new BadRequestException('Target already achived');
    }
    if (target.status === CommissionStatus.FAILED) {
      throw new BadRequestException('Target already failed');
    }

    // Resolve both dates first, then validate once, so moving a target to a
    // new range (new start after the old end) is not wrongly rejected.
    const startDate = moment(payload.start_date ?? target.start_date);
    const endDate = moment(payload.end_date ?? target.end_date);
    if (startDate.isAfter(endDate)) {
      throw new BadRequestException('Start date must be before end date');
    }

    const targeted_amnt = Number(payload.targeted_amnt ?? target.targeted_amnt);
    const commission_percentage = Number(
      payload.commission_percentage ?? target.commission_percentage,
    );
    if (payload.targeted_amnt || payload.commission_percentage) {
      target.commission_amount = commissionFor(
        targeted_amnt,
        commission_percentage,
      );
    }

    target.start_date = startDate.toDate();
    target.end_date = endDate.endOf('day').toDate();
    target.targeted_amnt = targeted_amnt;
    target.commission_percentage = commission_percentage;

    await targetRepo.save(target);

    if (targetUser.push_token) {
      await this.notificationService.sendNotification({
        tokens: [String(targetUser.push_token)],
        title: 'Target Update Notification',
        body: `Your assigned target has been revised. Kindly check your dashboard for updates.`,
        data: { targetId: target.id },
      });
    }
    return {
      success: true,
      message: 'Target updated successfully',
      data: target,
    };
  }

  async getAllTargets({ page = 1, limit = 10, status, userId }: GetTargetDto) {
    const skip = (page - 1) * limit;

    const targetRepo = await this.tenantDatabaseService.getRepository(Target);

    const query: FindOptionsWhere<Target> = {};

    if (status) {
      query.status = status;
    }
    if (userId) {
      query.user = { id: userId };
    }

    const targets = await targetRepo.find({
      where: query,
      relations: { user: true, created_by: true },
      select: {
        user: {
          id: true,
          name: true,
          phone: true,
        },
        created_by: {
          id: true,
          name: true,
          phone: true,
        },
      },
      order: { created_at: 'DESC' },
      take: limit,
      skip,
    });

    const total = await targetRepo.count({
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
      message: 'Targets fetched successfully',
      data: targets,
      meta,
    };
  }

  async getSingleTarget(targetCommissionId: number) {
    const targetRepo = await this.tenantDatabaseService.getRepository(Target);

    const target = await targetRepo.findOne({
      where: { id: targetCommissionId },
      relations: { user: true, created_by: true },
      select: {
        user: {
          id: true,
          name: true,
          phone: true,
        },
        created_by: {
          id: true,
          name: true,
          phone: true,
        },
      },
    });
    if (!target) {
      throw new NotFoundException('Target not found');
    }

    return {
      success: true,
      message: 'Target fetched successfully',
      data: target,
    };
  }

  async softDeleteTarget(targetCommissionId: number) {
    const targetRepo = await this.tenantDatabaseService.getRepository(Target);

    const target = await targetRepo.findOne({
      where: { id: targetCommissionId },
    });
    if (!target) {
      throw new NotFoundException('Target not found');
    }

    const deletedTargetResult = await targetRepo.softDelete({
      id: targetCommissionId,
    });

    if (deletedTargetResult.affected === 0) {
      throw new NotImplementedException('Something went wrong');
    }

    return {
      success: true,
      message: 'Target deleted successfully',
    };
  }

  async getPendingCommissions(page: number = 1, limit: number = 20) {
    const skip = (page - 1) * limit;
    const pcRepo = await this.tenantDatabaseService.getRepository(
      PendingCommissionEntity,
    );

    const [commissions, total] = await pcRepo.findAndCount({
      relations: { user: true, target: true },
      select: {
        user: { id: true, name: true, phone: true },
      },
      order: { created_at: 'DESC' },
      take: limit,
      skip,
    });

    const meta: API_Meta = {
      total,
      limit,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    };

    return {
      success: true,
      message: 'Pending commissions fetched successfully',
      data: commissions,
      meta,
    };
  }

  async approveCommission(commissionId: number) {
    const qr = await this.tenantDatabaseService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const pcRepo = qr.manager.getRepository(PendingCommissionEntity);
      const userRepo = qr.manager.getRepository(UserEntity);

      const pending = await pcRepo.findOne({
        where: { id: commissionId },
        relations: { user: true },
      });
      if (!pending) throw new NotFoundException('Pending commission not found');
      if (!pending.user) {
        throw new BadRequestException(
          'The user for this commission no longer exists',
        );
      }

      // Deleting the pending row claims it: a concurrent approval blocks on
      // the row, then deletes nothing and fails, so the user is paid once.
      const claimed = await pcRepo.delete({ id: commissionId });
      if (claimed.affected !== 1) {
        throw new NotFoundException('Pending commission not found');
      }

      const amount = Number(pending.commission);
      await userRepo.increment({ id: pending.user.id }, 'have_money', amount);
      await userRepo.increment({ id: pending.user.id }, 'incentive', amount);

      await qr.commitTransaction();
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }

    return {
      success: true,
      message: 'Commission approved and transferred to user',
    };
  }

  async rejectCommission(commissionId: number) {
    const pcRepo = await this.tenantDatabaseService.getRepository(
      PendingCommissionEntity,
    );

    const removed = await pcRepo.delete({ id: commissionId });
    if (removed.affected !== 1) {
      throw new NotFoundException('Pending commission not found');
    }

    return {
      success: true,
      message: 'Commission rejected',
    };
  }
}
