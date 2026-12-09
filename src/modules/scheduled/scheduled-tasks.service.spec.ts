import { TenantConnectionManager } from '@/database/tenant-connection.manager';
import { DbListEntity } from '@/entites/dbList.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import type { LoggerService } from '@nestjs/common';
import Redis from 'ioredis';
import { Repository } from 'typeorm';
import { ScheduledTasksService } from './scheduled-tasks.service';

describe('ScheduledTasksService lock', () => {
  const redis = { set: jest.fn(), eval: jest.fn(), del: jest.fn() };
  const logger = { log: jest.fn(), error: jest.fn() };
  const service = new ScheduledTasksService(
    redis as unknown as Redis,
    logger as unknown as LoggerService,
    {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as Repository<DbListEntity>,
    {} as TenantConnectionManager,
    {} as ReportUpdateService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('takes the lock with a random token and releases only that token', async () => {
    redis.set.mockResolvedValueOnce('OK');
    await service.handleDailyTasks();

    const [key, token, , ttl, nx] = redis.set.mock.calls[0] as unknown[];
    expect(key).toBe('daily_tasks_lock');
    expect(typeof token).toBe('string');
    expect(token).not.toBe('1');
    expect(ttl).toBeGreaterThanOrEqual(1800);
    expect(nx).toBe('NX');
    // compare-and-delete with the same token, never a blind DEL
    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('get', KEYS[1]) == ARGV[1]"),
      1,
      'daily_tasks_lock',
      token,
    );
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('skips when another instance holds the lock', async () => {
    redis.set.mockResolvedValueOnce(null);
    await service.handleDailyTasks();
    expect(redis.eval).not.toHaveBeenCalled();
  });
});
