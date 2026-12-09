import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ReportUpdateService } from '@/services/report-update.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrderService } from './order.service';

const qb = {
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  execute: jest.fn(),
};

const mockRepo = {
  find: jest.fn(),
  findOne: jest.fn(),
  findAndCount: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  update: jest.fn(),
  softDelete: jest.fn(),
  delete: jest.fn(),
  count: jest.fn(),
  increment: jest.fn(),
  decrement: jest.fn(),
  createQueryBuilder: jest.fn(() => qb),
};

const mockQr = {
  connect: jest.fn(),
  startTransaction: jest.fn(),
  commitTransaction: jest.fn(),
  rollbackTransaction: jest.fn(),
  release: jest.fn(),
  manager: { getRepository: jest.fn(() => mockRepo) },
};

const mockTenantDb = {
  getRepository: jest.fn(() => Promise.resolve(mockRepo)),
  createQueryRunner: jest.fn(() => Promise.resolve(mockQr)),
};

const mockReportService = {
  updateCashReport: jest.fn(),
  updateStockReport: jest.fn(),
};

const line = (
  product_id: number,
  qty: number,
  price: number,
  is_free = false,
) => ({
  product_id,
  qty,
  price,
  total: qty * price,
  is_free,
});

describe('OrderService', () => {
  let service: OrderService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRepo.findOne.mockReset();
    mockRepo.create.mockImplementation((d: Record<string, unknown>) => ({
      id: 1,
      ...d,
    }));
    mockRepo.save.mockImplementation((d: unknown) => d);
    mockRepo.update.mockResolvedValue({ affected: 1 });
    mockRepo.softDelete.mockResolvedValue({ affected: 1 });
    qb.execute.mockResolvedValue({ affected: 1 });
    service = new OrderService(
      mockTenantDb as unknown as TenantDatabaseService,
      mockReportService as unknown as ReportUpdateService,
    );
  });

  describe('createOrder', () => {
    const payload = {
      shop_id: 1,
      products: [line(1, 5, 100)],
      total_sale: 500,
      payment: 200,
    };

    it('creates an order', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 }) // customer
        .mockResolvedValueOnce({ id: 1, current_stock: '100.00' }); // product

      const result = await service.createOrder(payload, 1);
      expect(result.success).toBe(true);
      expect(mockRepo.save).toHaveBeenCalled();
    });

    it('throws if the customer does not exist', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.createOrder(payload, 1)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws if a product does not exist', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce(null);
      await expect(service.createOrder(payload, 1)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('compares stock numerically, not as decimal strings', async () => {
      // "100.00" < "20.00" is true as strings; 100 < 20 is false.
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: '100.00' });
      const result = await service.createOrder(
        { ...payload, products: [line(1, 20, 25)] },
        1,
      );
      expect(result.success).toBe(true);
    });

    it('throws on insufficient stock', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: '2.00' });
      await expect(service.createOrder(payload, 1)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('sums a paid and a free line of the same product against stock', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: '8.00' });
      await expect(
        service.createOrder(
          {
            ...payload,
            products: [line(1, 5, 100), line(1, 5, 0, true)],
            payment: 0,
          },
          1,
        ),
      ).rejects.toThrow('insufficient stock');
    });

    it('throws if products total does not match total_sale', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: 100 });
      await expect(
        service.createOrder({ ...payload, total_sale: 999 }, 1),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws if payment exceeds total_sale', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: 100 });
      await expect(
        service.createOrder({ ...payload, payment: 9999 }, 1),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws if a line total is not qty * price', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 1, current_stock: 100 });
      await expect(
        service.createOrder(
          {
            ...payload,
            products: [{ ...line(1, 5, 100), total: 999 }],
            total_sale: 999,
          },
          1,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateOrder', () => {
    // pg returns decimal columns as strings
    const stored = {
      id: 7,
      status: 'undelivered',
      total_sale: '1000.00',
      payment: '0.00',
      due: '1000.00',
      products: [
        {
          product_id: 1,
          qty: '5.00',
          price: '100.00',
          total: '500.00',
          is_free: false,
        },
        {
          product_id: 2,
          qty: '5.00',
          price: '100.00',
          total: '500.00',
          is_free: false,
        },
      ],
    };

    it('validates DB fallbacks as numbers and updates in a transaction', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce(stored) // initial read
        .mockResolvedValueOnce({ id: 1, current_stock: '50.00' }) // product 1
        .mockResolvedValueOnce({ id: 2, current_stock: '50.00' }) // product 2
        .mockResolvedValueOnce({ id: 7 }) // lock
        .mockResolvedValueOnce({ ...stored }) // re-read under lock
        .mockResolvedValueOnce({ ...stored }); // reload after update

      const result = await service.updateOrder(7, { payment: 100 });

      expect(result.success).toBe(true);
      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: 7 },
        { total_sale: 1000, payment: 100, due: 900 },
      );
      expect(mockQr.commitTransaction).toHaveBeenCalled();
    });

    it('rejects a wrong total even when products come from the DB', async () => {
      // Before the fix, "0" + "500.00" + "500.00" concatenated to NaN and the
      // total check silently passed for any total_sale.
      mockRepo.findOne
        .mockResolvedValueOnce(stored)
        .mockResolvedValueOnce({ id: 1, current_stock: 50 })
        .mockResolvedValueOnce({ id: 2, current_stock: 50 });

      await expect(service.updateOrder(7, { total_sale: 1 })).rejects.toThrow(
        'does not match total_sale',
      );
    });

    it('refuses to edit a delivered order', async () => {
      mockRepo.findOne.mockResolvedValueOnce({
        ...stored,
        status: 'delivered',
      });
      await expect(service.updateOrder(7, {})).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('deliverOrder', () => {
    const order = () => ({
      id: 1,
      status: 'undelivered',
      total_sale: '500.00',
      payment: '200.00',
      due: '300.00',
      shop: { id: 1, commission: 100 },
      created_by: { id: 3 },
      products: [{ product_id: 1, qty: '5.00' }],
    });

    it('delivers and applies side effects once, inside the transaction', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 }) // lock
        .mockResolvedValueOnce(order()) // order with relations
        .mockResolvedValueOnce(null) // delivery user target
        .mockResolvedValueOnce(null) // creator target
        .mockResolvedValueOnce({ id: 1, current_stock: '95.00' }); // stock report

      const result = await service.deliverOrder(1, 2, 300, 0, undefined);

      expect(result.success).toBe(true);
      expect(mockQr.commitTransaction).toHaveBeenCalled();
      expect(mockRepo.findOne.mock.calls[0][0]).toMatchObject({
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockReportService.updateStockReport).toHaveBeenCalledWith(
        1,
        5,
        0,
        95,
        mockQr.manager,
      );
    });

    it('rejects a second delivery of the same order', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ ...order(), status: 'delivered' });

      await expect(
        service.deliverOrder(1, 2, 300, 0, undefined),
      ).rejects.toThrow('already delivered');
      expect(mockQr.rollbackTransaction).toHaveBeenCalled();
      expect(mockQr.commitTransaction).not.toHaveBeenCalled();
    });

    it('throws if the order does not exist', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.deliverOrder(999, 2, 0, 0, undefined),
      ).rejects.toThrow(NotFoundException);
    });

    it('fails instead of driving stock negative', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce(order());
      qb.execute.mockResolvedValueOnce({ affected: 0 });

      await expect(
        service.deliverOrder(1, 2, 300, 0, undefined),
      ).rejects.toThrow('insufficient stock');
      expect(mockQr.rollbackTransaction).toHaveBeenCalled();
    });

    it('decrements stock once per product, summing paid and free lines', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({
          ...order(),
          products: [
            { product_id: 1, qty: '5.00' },
            { product_id: 1, qty: '3.00' },
          ],
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 1, current_stock: 92 });

      await service.deliverOrder(1, 2, 300, 0, undefined);

      expect(qb.execute).toHaveBeenCalledTimes(1);
      expect(qb.where).toHaveBeenCalledWith(
        'id = :productId AND current_stock >= :qty',
        { productId: 1, qty: 8 },
      );
    });
  });

  describe('deliverOrder: sales target credit', () => {
    const order = (commission: number, creatorId: number, total = 10000) => ({
      id: 1,
      status: 'undelivered',
      total_sale: total,
      payment: 0,
      due: total,
      shop: { id: 1, commission },
      created_by: { id: creatorId },
      products: [{ product_id: 1, qty: 1 }],
    });

    const deliver = async (
      o: ReturnType<typeof order>,
      targets: ({ id: number } | null)[],
    ) => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce(o);
      for (const t of targets) mockRepo.findOne.mockResolvedValueOnce(t);
      mockRepo.findOne.mockResolvedValueOnce({ id: 1, current_stock: 10 });
      await service.deliverOrder(1, 2, 0, 0, undefined);
    };

    const targetIncrements = () =>
      (mockRepo.increment.mock.calls as unknown[][]).filter(
        (c) => c[1] === 'achived_amnt',
      );

    it('credits the full amount when creator and delivery user are the same', async () => {
      await deliver(order(60, 2), [{ id: 10 }]);
      expect(targetIncrements()).toEqual([[{ id: 10 }, 'achived_amnt', 6000]]);
    });

    it('splits 50/50 between delivery user and creator', async () => {
      await deliver(order(40, 3), [{ id: 10 }, { id: 11 }]);
      expect(targetIncrements()).toEqual([
        [{ id: 10 }, 'achived_amnt', 2000],
        [{ id: 11 }, 'achived_amnt', 2000],
      ]);
    });

    it('gives the odd unit to the creator so the split adds up', async () => {
      await deliver(order(100, 3, 2501), [{ id: 10 }, { id: 11 }]);
      expect(targetIncrements()).toEqual([
        [{ id: 10 }, 'achived_amnt', 1250],
        [{ id: 11 }, 'achived_amnt', 1251],
      ]);
    });

    it('only looks for running targets covering today', async () => {
      await deliver(order(100, 2), [null]);
      const targetQuery = mockRepo.findOne.mock.calls[2][0] as {
        where: Record<string, unknown>;
      };
      expect(targetQuery.where).toHaveProperty('start_date');
      expect(targetQuery.where).toHaveProperty('end_date');
      expect(targetIncrements()).toEqual([]);
    });
  });

  describe('collectPayment', () => {
    const delivered = () => ({
      id: 1,
      status: 'delivered',
      total_sale: '50000.00',
      payment: '0.00',
      due: '300.00',
      discount: '0.00',
      shop: { id: 1 },
    });

    it('counts the discount toward collection in the cash report', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 }) // lock
        .mockResolvedValueOnce(delivered())
        .mockResolvedValueOnce({ id: 5, name: 'Discount' }); // category

      await service.collectPayment(1, { amount: 295, discount: 5 }, 1);

      expect(mockReportService.updateCashReport).toHaveBeenCalledWith(
        'collection',
        300,
        mockQr.manager,
      );
      expect(mockReportService.updateCashReport).toHaveBeenCalledWith(
        'expense',
        5,
        mockQr.manager,
      );
      expect(mockQr.commitTransaction).toHaveBeenCalled();
    });

    it('locks the order before checking the due', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce(delivered());
      await service.collectPayment(1, { amount: 100 }, 1);
      expect(mockRepo.findOne.mock.calls[0][0]).toMatchObject({
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('throws if amount exceeds due', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce(delivered());
      await expect(
        service.collectPayment(1, { amount: 999 }, 1),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws if the order is not delivered', async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ ...delivered(), status: 'undelivered' });
      await expect(
        service.collectPayment(1, { amount: 100 }, 1),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteOrder', () => {
    it('deletes an undelivered order', async () => {
      mockRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'undelivered' });
      const result = await service.deleteOrder(1);
      expect(result.success).toBe(true);
    });

    it('throws if the order is delivered', async () => {
      mockRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'delivered' });
      await expect(service.deleteOrder(1)).rejects.toThrow(BadRequestException);
    });

    it('throws if not found', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.deleteOrder(999)).rejects.toThrow(NotFoundException);
    });
  });
});
