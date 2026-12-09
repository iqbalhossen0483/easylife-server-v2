import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ReportUpdateService } from '@/services/report-update.service';
import { PurchaseService } from './purchase.service';

describe('PurchaseService.paySupplier', () => {
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((d: Record<string, unknown>) => d),
    save: jest.fn((d: unknown) => Promise.resolve(d)),
    update: jest.fn(),
    increment: jest.fn(),
    decrement: jest.fn(),
  };
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: { getRepository: jest.fn(() => repo) },
  };
  const report = { updateCashReport: jest.fn(), updateStockReport: jest.fn() };
  const service = new PurchaseService(
    {
      createQueryRunner: () => Promise.resolve(qr),
    } as unknown as TenantDatabaseService,
    report as unknown as ReportUpdateService,
  );
  const purchase = () => ({
    id: 4,
    payment: '0.00',
    due: '500.00',
    supplier: { id: 2 },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    repo.findOne.mockReset();
  });

  it('records only the payment, not the purchase again, in the cash report', async () => {
    repo.findOne
      .mockResolvedValueOnce({ id: 4 }) // lock
      .mockResolvedValueOnce(purchase())
      .mockResolvedValueOnce({ id: 1, have_money: '1000.00' });

    const result = await service.paySupplier(4, { amount: 200 } as never, 1);

    expect(report.updateCashReport).toHaveBeenCalledTimes(1);
    expect(report.updateCashReport).toHaveBeenCalledWith(
      'payment',
      200,
      qr.manager,
    );
    expect(repo.update).toHaveBeenCalledWith(
      { id: 4 },
      { payment: 200, due: 300 },
    );
    expect(result.data.remaining_due).toBe(300);
  });

  it('validates the due under lock (no overpaying)', async () => {
    repo.findOne
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce({ ...purchase(), due: '100.00' });

    await expect(
      service.paySupplier(4, { amount: 200 } as never, 1),
    ).rejects.toThrow('greater than due');
    expect(repo.findOne.mock.calls[0][0]).toMatchObject({
      lock: { mode: 'pessimistic_write' },
    });
    expect(qr.rollbackTransaction).toHaveBeenCalled();
  });

  it("checks the payer's balance under lock", async () => {
    repo.findOne
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce(purchase())
      .mockResolvedValueOnce({ id: 1, have_money: '50.00' });

    await expect(
      service.paySupplier(4, { amount: 200 } as never, 1),
    ).rejects.toThrow('Insufficient balance');
    expect(repo.decrement).not.toHaveBeenCalled();
  });
});
