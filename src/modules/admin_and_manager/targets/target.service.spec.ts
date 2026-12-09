import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { NotificationService } from '@/services/notification.service';
import { NotFoundException } from '@nestjs/common';
import { commissionFor, TargetService } from './target.service';

describe('commissionFor', () => {
  it('treats the percentage as a percentage', () => {
    expect(commissionFor(100000, 2)).toBe(2000);
    expect(commissionFor(12345, 1.5)).toBe(185.18);
  });
});

describe('TargetService.approveCommission', () => {
  const repo = {
    findOne: jest.fn(),
    delete: jest.fn(),
    increment: jest.fn(),
  };
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: { getRepository: jest.fn(() => repo) },
  };
  const service = new TargetService(
    {
      createQueryRunner: () => Promise.resolve(qr),
    } as unknown as TenantDatabaseService,
    {} as NotificationService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('pays the commission once', async () => {
    repo.findOne.mockResolvedValueOnce({
      id: 3,
      commission: '2000.00',
      user: { id: 7 },
    });
    repo.delete.mockResolvedValueOnce({ affected: 1 });

    await service.approveCommission(3);

    expect(repo.increment).toHaveBeenCalledWith({ id: 7 }, 'have_money', 2000);
    expect(repo.increment).toHaveBeenCalledWith({ id: 7 }, 'incentive', 2000);
    expect(qr.commitTransaction).toHaveBeenCalled();
  });

  it('does not pay when a concurrent approval already claimed it', async () => {
    repo.findOne.mockResolvedValueOnce({
      id: 3,
      commission: '2000.00',
      user: { id: 7 },
    });
    repo.delete.mockResolvedValueOnce({ affected: 0 });

    await expect(service.approveCommission(3)).rejects.toThrow(
      NotFoundException,
    );
    expect(repo.increment).not.toHaveBeenCalled();
    expect(qr.rollbackTransaction).toHaveBeenCalled();
  });
});
