// import { BadRequestException, NotFoundException } from '@nestjs/common';
// import { ExpenseService } from './expense.service';

// const mockRepo = {
//   find: jest.fn(),
//   findOne: jest.fn(),
//   findAndCount: jest.fn(),
//   create: jest.fn().mockImplementation((d) => ({ id: 1, ...d })),
//   save: jest.fn().mockImplementation((d) => d),
//   softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
//   increment: jest.fn(),
//   decrement: jest.fn(),
// };

// const mockQr = {
//   connect: jest.fn(),
//   startTransaction: jest.fn(),
//   commitTransaction: jest.fn(),
//   rollbackTransaction: jest.fn(),
//   release: jest.fn(),
//   manager: { getRepository: jest.fn().mockReturnValue(mockRepo) },
// };

// const mockTenantDb = {
//   getRepository: jest.fn().mockResolvedValue(mockRepo),
//   createQueryRunner: jest.fn().mockResolvedValue(mockQr),
// };

// const mockReportService = {
//   updateCashReport: jest.fn(),
// };

// describe('ExpenseService', () => {
//   let service: ExpenseService;

//   beforeEach(() => {
//     service = new ExpenseService(mockTenantDb as any, mockReportService as any);
//     jest.clearAllMocks();
//     mockRepo.create.mockImplementation((d) => ({ id: 1, ...d }));
//     mockRepo.save.mockImplementation((d) => d);
//   });

//   describe('submitExpense', () => {
//     it('should auto-approve for super_admin', async () => {
//       mockRepo.findOne
//         .mockResolvedValueOnce({ id: 1, designation: 'super_admin' }) // user
//         .mockResolvedValueOnce({ id: 1, name: 'Salary' }); // category

//       const result = await service.submitExpense(
//         { type_id: 1, amount: 5000 },
//         1,
//       );

//       expect(result.success).toBe(true);
//       expect(result.message).toBe('Expense approved and recorded');
//       expect(mockReportService.updateCashReport).toHaveBeenCalledWith(
//         'expense',
//         5000,
//       );
//     });

//     it('should set pending for non-admin', async () => {
//       mockRepo.findOne
//         .mockResolvedValueOnce({ id: 2, designation: 'sales_man' })
//         .mockResolvedValueOnce({ id: 1, name: 'Salary' });

//       const result = await service.submitExpense(
//         { type_id: 1, amount: 3000 },
//         2,
//       );

//       expect(result.success).toBe(true);
//       expect(result.message).toBe('Expense submitted for approval');
//       expect(mockReportService.updateCashReport).not.toHaveBeenCalled();
//     });

//     it('should throw if category not found', async () => {
//       mockRepo.findOne
//         .mockResolvedValueOnce({ id: 1, designation: 'super_admin' })
//         .mockResolvedValueOnce(null);

//       await expect(
//         service.submitExpense({ type_id: 999, amount: 100 }, 1),
//       ).rejects.toThrow(NotFoundException);
//     });
//   });

//   describe('approveExpense', () => {
//     it('should approve pending expense', async () => {
//       mockRepo.findOne.mockResolvedValue({
//         id: 1,
//         status: 'pending',
//         amount: 5000,
//         created_by: { id: 2 },
//       });

//       const result = await service.approveExpense(1, 1);
//       expect(result.success).toBe(true);
//       expect(mockQr.commitTransaction).toHaveBeenCalled();
//     });

//     it('should throw if expense is not pending', async () => {
//       mockRepo.findOne.mockResolvedValue({
//         id: 1,
//         status: 'approved',
//         amount: 5000,
//         created_by: { id: 2 },
//       });

//       await expect(service.approveExpense(1, 1)).rejects.toThrow(
//         BadRequestException,
//       );
//     });

//     it('should throw if expense not found', async () => {
//       mockRepo.findOne.mockResolvedValue(null);
//       await expect(service.approveExpense(999, 1)).rejects.toThrow(
//         NotFoundException,
//       );
//     });
//   });

//   describe('rejectExpense', () => {
//     it('should reject pending expense', async () => {
//       mockRepo.findOne.mockResolvedValue({ id: 1, status: 'pending' });

//       const result = await service.rejectExpense(1);
//       expect(result.success).toBe(true);
//       expect(mockRepo.softDelete).toHaveBeenCalledWith({ id: 1 });
//     });

//     it('should throw if not pending', async () => {
//       mockRepo.findOne.mockResolvedValue({ id: 1, status: 'approved' });
//       await expect(service.rejectExpense(1)).rejects.toThrow(
//         BadRequestException,
//       );
//     });
//   });

//   describe('getAllExpenses', () => {
//     it('should return paginated expenses', async () => {
//       mockRepo.findAndCount.mockResolvedValue([[{ id: 1 }], 1]);

//       const result = await service.getAllExpenses({ page: 1, limit: 10 });
//       expect(result.success).toBe(true);
//       expect(result.meta.total).toBe(1);
//     });
//   });
// });

// ---------------------------------------------------------------------------
// Approve / reject races and the super-admin submit path
// ---------------------------------------------------------------------------
import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ExpenseStatus } from '@/entites/expense.entity';
import { Designation } from '@/entites/user.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import { BadRequestException } from '@nestjs/common';
import { ExpenseService } from './expense.service';

describe('ExpenseService', () => {
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((d: Record<string, unknown>) => ({ id: 1, ...d })),
    save: jest.fn((d: unknown) => Promise.resolve(d)),
    update: jest.fn(),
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
  const tenantDb = {
    getRepository: jest.fn(() => Promise.resolve(repo)),
    createQueryRunner: jest.fn(() => Promise.resolve(qr)),
  };
  const report = { updateCashReport: jest.fn() };
  const service = new ExpenseService(
    tenantDb as unknown as TenantDatabaseService,
    report as unknown as ReportUpdateService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    repo.findOne.mockReset();
  });

  const pendingExpense = () => ({
    id: 9,
    amount: '250.00',
    status: ExpenseStatus.PENDING,
    created_by: { id: 3 },
  });

  it('approves only while the expense is still pending', async () => {
    repo.findOne.mockResolvedValueOnce(pendingExpense());
    repo.update.mockResolvedValueOnce({ affected: 1 });

    await service.approveExpense(9, 1);

    expect(repo.update).toHaveBeenCalledWith(
      { id: 9, status: ExpenseStatus.PENDING },
      expect.objectContaining({ status: ExpenseStatus.APPROVED }),
    );
    expect(repo.decrement).toHaveBeenCalledTimes(1);
    expect(qr.commitTransaction).toHaveBeenCalled();
  });

  it('does not debit twice when a concurrent approval already won', async () => {
    repo.findOne.mockResolvedValueOnce(pendingExpense());
    repo.update.mockResolvedValueOnce({ affected: 0 });

    await expect(service.approveExpense(9, 1)).rejects.toThrow(
      BadRequestException,
    );
    expect(repo.decrement).not.toHaveBeenCalled();
    expect(report.updateCashReport).not.toHaveBeenCalled();
    expect(qr.rollbackTransaction).toHaveBeenCalled();
    expect(qr.release).toHaveBeenCalled();
  });

  it('rejects only while the expense is still pending', async () => {
    repo.findOne.mockResolvedValueOnce(pendingExpense());
    repo.update.mockResolvedValueOnce({ affected: 0 });
    await expect(service.rejectExpense(9)).rejects.toThrow(BadRequestException);
  });

  it('records a super-admin expense atomically on one released connection', async () => {
    repo.findOne
      .mockResolvedValueOnce({ id: 1, designation: Designation.SUPER_ADMIN })
      .mockResolvedValueOnce({ id: 4, name: 'Fuel' });

    await service.submitExpense({ type_id: 4, amount: 120 } as never, 1);

    expect(qr.startTransaction).toHaveBeenCalled();
    expect(report.updateCashReport).toHaveBeenCalledWith(
      'expense',
      120,
      qr.manager,
    );
    expect(qr.commitTransaction).toHaveBeenCalled();
    expect(qr.release).toHaveBeenCalled();
  });

  it('keeps a normal user expense pending without touching balances', async () => {
    repo.findOne
      .mockResolvedValueOnce({ id: 3, designation: Designation.SALES_MAN })
      .mockResolvedValueOnce({ id: 4, name: 'Fuel' });

    await service.submitExpense({ type_id: 4, amount: 120 } as never, 3);

    expect(repo.decrement).not.toHaveBeenCalled();
    expect(report.updateCashReport).not.toHaveBeenCalled();
    expect(tenantDb.createQueryRunner).not.toHaveBeenCalled();
  });
});
