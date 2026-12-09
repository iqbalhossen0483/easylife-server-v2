import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ProductType } from '@/entites/product.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import { BadRequestException } from '@nestjs/common';
import { ProductionService } from './production.service';

describe('ProductionService.createProduction', () => {
  const repo = {
    find: jest.fn(),
    create: jest.fn((d: Record<string, unknown>) => ({ id: 1, ...d })),
    save: jest.fn((d: unknown) => Promise.resolve(d)),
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
  const report = { updateStockReport: jest.fn() };
  const service = new ProductionService(
    {
      createQueryRunner: () => Promise.resolve(qr),
    } as unknown as TenantDatabaseService,
    report as unknown as ReportUpdateService,
  );

  const main = {
    id: 1,
    name: 'Coffee',
    type: ProductType.MAIN_PRODUCT,
    current_stock: '10.00',
  };
  const bean = {
    id: 2,
    name: 'Beans',
    type: ProductType.RAW_MATERIAL,
    current_stock: '50.00',
  };

  beforeEach(() => jest.clearAllMocks());

  it('moves stock on current_stock and records report inflow/outflow', async () => {
    repo.find.mockResolvedValueOnce([main, bean]);

    await service.createProduction(
      {
        product_id: 1,
        production: 5,
        components: [{ product_id: 2, qty: 20 }],
      } as never,
      9,
    );

    expect(repo.increment).toHaveBeenCalledWith({ id: 1 }, 'current_stock', 5);
    expect(repo.decrement).toHaveBeenCalledWith({ id: 2 }, 'current_stock', 20);
    expect(report.updateStockReport).toHaveBeenCalledWith(
      1,
      0,
      5,
      15,
      qr.manager,
    );
    expect(report.updateStockReport).toHaveBeenCalledWith(
      2,
      20,
      0,
      30,
      qr.manager,
    );
    expect(qr.commitTransaction).toHaveBeenCalled();
  });

  it('rejects a component without enough stock', async () => {
    repo.find.mockResolvedValueOnce([main, bean]);
    await expect(
      service.createProduction(
        {
          product_id: 1,
          production: 5,
          components: [{ product_id: 2, qty: 51 }],
        } as never,
        9,
      ),
    ).rejects.toThrow('Insufficient stock');
    expect(repo.decrement).not.toHaveBeenCalled();
    expect(qr.rollbackTransaction).toHaveBeenCalled();
  });

  it('rejects a component that is not a raw material', async () => {
    repo.find.mockResolvedValueOnce([
      main,
      { ...bean, type: ProductType.MAIN_PRODUCT },
    ]);
    await expect(
      service.createProduction(
        {
          product_id: 1,
          production: 5,
          components: [{ product_id: 2, qty: 1 }],
        } as never,
        9,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects the product as its own component', async () => {
    await expect(
      service.createProduction(
        {
          product_id: 1,
          production: 5,
          components: [{ product_id: 1, qty: 1 }],
        } as never,
        9,
      ),
    ).rejects.toThrow('own components');
  });
});
