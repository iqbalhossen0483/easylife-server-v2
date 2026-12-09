import { REDIS_CLIENT } from '@/configs/redis.config.module';
import { TenantConnectionManager } from '@/database/tenant-connection.manager';
import { DbListEntity } from '@/entites/dbList.entity';
import { PendingCommissionEntity } from '@/entites/pending_commission.entity';
import { CommissionStatus, Target } from '@/entites/target.entity';
import type { LoggerService } from '@nestjs/common';
import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { ReportUpdateService } from '@/services/report-update.service';
import { randomUUID } from 'crypto';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import { LessThan, Repository } from 'typeorm';

const LOCK_KEY = 'daily_tasks_lock';
const LOCK_TTL_SECONDS = 30 * 60;
const RELEASE_LOCK_SCRIPT = `
  if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
  end
  return 0`;

@Injectable()
export class ScheduledTasksService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(WINSTON_MODULE_NEST_PROVIDER)
    private readonly logger: LoggerService,
    @InjectRepository(DbListEntity)
    private readonly dbListRepo: Repository<DbListEntity>,
    private readonly connectionManager: TenantConnectionManager,
    private readonly reportService: ReportUpdateService,
  ) {}

  // Midnight in Bangladesh. The explicit timeZone keeps it right even if the
  // server clock is ever changed from Asia/Dhaka.
  @Cron('0 0 * * *', { name: 'daily_tasks', timeZone: 'Asia/Dhaka' })
  async handleDailyTasks() {
    // Random token + compare-and-delete: if a run outlives the TTL and another
    // instance takes the lock, the first run must not delete the second's lock.
    // The TTL is generous because the run loops over every tenant.
    const lockToken = randomUUID();
    const lockAcquired = await this.redis.set(
      LOCK_KEY,
      lockToken,
      'EX',
      LOCK_TTL_SECONDS,
      'NX',
    );

    if (!lockAcquired) {
      this.logger.log('Daily tasks already running, skipping', 'CronJob');
      return;
    }

    this.logger.log('Starting daily tasks', 'CronJob');

    try {
      const tenants = await this.dbListRepo.find();

      for (const tenant of tenants) {
        try {
          await this.createDailyCashReport(tenant.db_name);
          await this.processExpiredTargets(tenant.db_name);
          this.logger.log(
            `Daily tasks completed for tenant: ${tenant.db_name}`,
            'CronJob',
          );
        } catch (err) {
          this.logger.error(
            `Daily task failed for tenant ${tenant.db_name}`,
            err instanceof Error ? err.stack : String(err),
            'CronJob',
          );
        }
      }

      this.logger.log('All daily tasks completed', 'CronJob');
    } finally {
      await this.redis.eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, lockToken);
    }
  }

  private async createDailyCashReport(dbName: string) {
    // Same code path as the report writes (business date, opening carried from
    // the last row, insert-or-ignore), so the cron and the first sale of the
    // day can't create two rows.
    const dataSource = await this.connectionManager.getDataSource(dbName);
    await this.reportService.ensureDailyCashReport(dataSource.manager);
  }

  private async processExpiredTargets(dbName: string) {
    const targetRepo = await this.connectionManager.getRepository(
      dbName,
      Target,
    );

    // Find expired running targets
    const expiredTargets = await targetRepo.find({
      where: {
        status: CommissionStatus.RUNNING,
        end_date: LessThan(new Date()),
      },
      relations: { user: true },
    });

    const dataSource = await this.connectionManager.getDataSource(dbName);
    for (const target of expiredTargets) {
      const achieved = Number(target.achived_amnt);
      const targeted = Number(target.targeted_amnt);
      const status =
        achieved >= targeted
          ? CommissionStatus.ACHIVED
          : CommissionStatus.FAILED;

      // Status change and pending commission are one unit: if the commission
      // insert failed after the status was saved, the target would no longer
      // be RUNNING and its commission would never be created.
      await dataSource.transaction(async (manager) => {
        const updated = await manager
          .getRepository(Target)
          .update(
            { id: target.id, status: CommissionStatus.RUNNING },
            { status },
          );
        if (updated.affected !== 1) return; // already processed elsewhere
        if (status !== CommissionStatus.ACHIVED) return;

        const pcRepo = manager.getRepository(PendingCommissionEntity);
        const alreadyExists = await pcRepo.findOne({
          where: { target: { id: target.id } },
        });
        if (alreadyExists) return;

        const commission =
          Math.round(
            Math.min(targeted, achieved) * Number(target.commission_percentage),
          ) / 100;

        await pcRepo.save(
          pcRepo.create({ user: target.user, target, commission, achieved }),
        );
      });
    }
  }
}
