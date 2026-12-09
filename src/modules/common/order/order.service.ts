import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { CustomerEntity } from '@/entites/customer.entity';
import {
  ExpenseCategoryEntity,
  ExpenseEntity,
  ExpenseStatus,
} from '@/entites/expense.entity';
import {
  CollectionEntity,
  DiscountEntity,
  OrderEntity,
  OrderProductEntity,
  OrderStatus,
} from '@/entites/order.entity';
import { ProductEntity } from '@/entites/product.entity';
import { CommissionStatus, Target } from '@/entites/target.entity';
import { UserEntity } from '@/entites/user.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import { API_Meta } from '@/types/common';
import { clampLimit } from '@/utils/file.util';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import moment from 'moment';
import {
  Between,
  EntityManager,
  FindOptionsWhere,
  LessThanOrEqual,
  MoreThan,
  MoreThanOrEqual,
  QueryRunner,
  Repository,
} from 'typeorm';
import {
  CollectPaymentDto,
  CreateOrderDto,
  GetAllOrderDto,
  OrderProductItemDto,
  UpdateOrderDto,
} from './order.dto';

@Injectable()
export class OrderService {
  constructor(
    private readonly tenantDbService: TenantDatabaseService,
    private readonly reportService: ReportUpdateService,
  ) {}

  async orderValidation(
    products: OrderProductItemDto[],
    total_sale: number,
    payment?: number,
  ) {
    const productRepo = await this.tenantDbService.getRepository(ProductEntity);

    // Values may come from the DB (pg returns decimals as strings), so coerce
    // everything before doing arithmetic or comparisons.
    total_sale = Number(total_sale);
    payment = Number(payment ?? 0);
    products = products.map((p) => ({
      ...p,
      qty: Number(p.qty),
      price: Number(p.price),
      total: Number(p.total),
    }));

    // Stock is checked against the total quantity per product, since a paid
    // and a free line may share a product.
    const qtyByProduct = new Map<number, number>();
    for (const p of products) {
      qtyByProduct.set(
        p.product_id,
        (qtyByProduct.get(p.product_id) ?? 0) + p.qty,
      );
    }
    for (const [productId, qty] of qtyByProduct) {
      const product = await productRepo.findOne({ where: { id: productId } });
      if (!product) throw new NotFoundException('Product not found');
      if (Number(product.current_stock) < qty) {
        throw new BadRequestException('Product has insufficient stock');
      }
    }

    // validate products and calculate total
    const productSet = new Set();
    let calculatedTotal = 0;
    for (const p of products) {
      calculatedTotal += p.total;
      // If price is 0, it must be marked as free
      if (p.price === 0 && !p.is_free) {
        throw new BadRequestException(
          `Product #"${p.product_id}" price is 0 but not marked as free`,
        );
      }

      // validate product duplication in the list
      if (productSet.has(p.product_id) && !p.is_free) {
        throw new BadRequestException(
          `Product #"${p.product_id}" is duplicated in the list`,
        );
      }
      productSet.add(p.product_id);

      // Validate each product's total = qty * price
      const expectedTotal = p.qty * p.price;
      if (Math.abs(expectedTotal - p.total) > 0.01) {
        throw new BadRequestException(
          `Product #"${p.product_id}" total (${p.total}) does not match qty(${p.qty}) × price(${p.price}) = ${expectedTotal}`,
        );
      }
    }

    // Validate products total matches total_sale
    if (Math.abs(calculatedTotal - total_sale) > 0.01) {
      throw new BadRequestException(
        `Products total (${calculatedTotal}) does not match total_sale (${total_sale})`,
      );
    }

    // Validate payment does not exceed total_sale
    if (payment > total_sale) {
      throw new BadRequestException('Payment cannot exceed total sale amount');
    }
  }

  async createOrder(payload: CreateOrderDto, currentUserId: number) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const customerRepo =
      await this.tenantDbService.getRepository(CustomerEntity);

    const customer = await customerRepo.findOne({
      where: { id: payload.shop_id },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    await this.orderValidation(
      payload.products,
      payload.total_sale,
      payload.payment,
    );

    const orderProducts = payload.products.map((p) => {
      const op = new OrderProductEntity();
      op.product_id = p.product_id;
      op.qty = p.qty;
      op.price = p.price;
      op.total = p.total;
      op.is_free = p.is_free;
      return op;
    });

    const order = orderRepo.create({
      shop: customer,
      created_by: { id: currentUserId } as UserEntity,
      total_sale: payload.total_sale,
      payment: payload.payment ?? 0,
      due: payload.total_sale - (payload.payment ?? 0),
      status: OrderStatus.UNDELIVERED,
      products: orderProducts,
    });

    if (orderProducts.some((p) => p.is_free)) {
      order.status = OrderStatus.PENDING;
    }

    await orderRepo.save(order);

    return {
      success: true,
      message: 'Order created successfully',
      data: order,
    };
  }

  async getAllOrders({
    page = 1,
    limit = 10,
    shop_id,
    user_id,
    status,
    start_date,
    end_date,
    has_due,
  }: GetAllOrderDto) {
    const take = clampLimit(limit);
    const skip = (page - 1) * take;
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);

    const query: FindOptionsWhere<OrderEntity> = {};

    if (shop_id) query.shop = { id: shop_id };
    if (user_id) query.delivered_by = { id: user_id };
    if (status) query.status = status;
    if (start_date && end_date) {
      const start = moment(start_date).startOf('day');
      const end = moment(end_date).endOf('day');
      query.created_at = Between(start.toDate(), end.toDate());
    }
    if (has_due) {
      query.due = MoreThan(0);
    }

    const [orders, total] = await orderRepo.findAndCount({
      where: query,
      relations: {
        shop: true,
        created_by: true,
        delivered_by: true,
        products: true,
      },
      select: {
        shop: { id: true, shop_name: true, phone: true },
        created_by: { id: true, name: true },
        delivered_by: { id: true, name: true },
      },
      order: { created_at: 'DESC' },
      take,
      skip,
    });

    const meta: API_Meta = {
      total,
      limit: take,
      currentPage: page,
      totalPages: Math.ceil(total / take),
    };

    return {
      success: true,
      message: 'Orders fetched successfully',
      data: orders,
      meta,
    };
  }

  async getSingleOrder(orderId: number) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);

    const order = await orderRepo.findOne({
      where: { id: orderId },
      relations: {
        shop: true,
        created_by: true,
        delivered_by: true,
        products: true,
        collections: { receiver: true },
      },
      select: {
        shop: { id: true, shop_name: true, phone: true, address: true },
        created_by: { id: true, name: true },
        delivered_by: { id: true, name: true },
        collections: {
          id: true,
          amount: true,
          discount: true,
          notes: true,
          created_at: true,
          receiver: { id: true, name: true },
        },
      },
    });

    if (!order) throw new NotFoundException('Order not found');

    return {
      success: true,
      message: 'Order fetched successfully',
      data: order,
    };
  }

  async updateOrder(orderId: number, payload: UpdateOrderDto) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const existing = await orderRepo.findOne({
      where: { id: orderId },
      relations: { products: true },
    });
    if (!existing) throw new NotFoundException('Order not found');

    if (existing.status === OrderStatus.DELIVERED) {
      throw new BadRequestException('Cannot edit a delivered order');
    }

    // Fallbacks come from the DB as decimal strings: coerce to numbers.
    const total_sale = Number(payload.total_sale ?? existing.total_sale);
    const payment = Number(payload.payment ?? existing.payment);
    const products =
      payload.products ??
      existing.products.map((p) => ({
        product_id: p.product_id,
        qty: Number(p.qty),
        price: Number(p.price),
        total: Number(p.total),
        is_free: p.is_free,
      }));

    await this.orderValidation(products, total_sale, payment);

    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    let order: OrderEntity;
    try {
      const txOrderRepo = qr.manager.getRepository(OrderEntity);
      // Re-read under lock so an edit can't race a delivery.
      await this.lockOrder(txOrderRepo, orderId);
      const current = await txOrderRepo.findOne({ where: { id: orderId } });
      if (!current) throw new NotFoundException('Order not found');
      if (current.status === OrderStatus.DELIVERED) {
        throw new BadRequestException('Cannot edit a delivered order');
      }

      const update: Partial<OrderEntity> = {
        total_sale,
        payment,
        due: total_sale - payment,
      };

      // Replace products if provided. The order is updated with update()
      // rather than save() so the cascade on order.products can't re-insert
      // the rows that were just deleted.
      if (payload.products) {
        const opRepo = qr.manager.getRepository(OrderProductEntity);
        await opRepo.delete({ order: { id: orderId } });

        const newProducts = payload.products.map((p) => {
          const op = new OrderProductEntity();
          op.product_id = p.product_id;
          op.qty = p.qty;
          op.price = p.price;
          op.total = p.total;
          op.order = { id: orderId } as OrderEntity;
          op.is_free = p.is_free;
          return op;
        });
        await opRepo.save(newProducts);

        update.status = newProducts.some((p) => p.is_free)
          ? OrderStatus.PENDING
          : OrderStatus.UNDELIVERED;
      }

      await txOrderRepo.update({ id: orderId }, update);
      order = (await txOrderRepo.findOne({
        where: { id: orderId },
        relations: { products: true },
      }))!;
      await qr.commitTransaction();
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }

    return {
      success: true,
      message: 'Order updated successfully',
      data: order,
    };
  }

  async deliverOrder(
    orderId: number,
    currentUserId: number,
    cashReceived: number,
    discount: number,
    notes: string | undefined,
  ) {
    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();

    try {
      const totalReceived = cashReceived + discount;

      const orderRepo = qr.manager.getRepository(OrderEntity);
      // Lock the order row first (FOR UPDATE can't be applied to the outer
      // joins below). A concurrent delivery of the same order waits here and
      // then sees status = DELIVERED, so stock/balances are applied once.
      await this.lockOrder(orderRepo, orderId);
      const order = await orderRepo.findOne({
        where: { id: orderId },
        relations: {
          shop: true,
          delivered_by: true,
          created_by: true,
          products: true,
        },
      });
      if (!order) throw new NotFoundException('Order not found');

      if (order.status === OrderStatus.DELIVERED) {
        throw new BadRequestException('Order already delivered');
      }

      if (order.status === OrderStatus.PENDING) {
        throw new BadRequestException(
          'Order is still pending due to free products. Please update the order before delivering.',
        );
      }

      if (Number(order.due) < totalReceived) {
        throw new BadRequestException(
          `Total received (${totalReceived}) exceeds remaining due (${order.due})`,
        );
      }

      if (discount && Number(order.due) > totalReceived) {
        throw new BadRequestException(
          `Can only apply discount to the amount being collected in this transaction`,
        );
      }

      if (discount && discount > Number(order.total_sale) * 0.01) {
        throw new BadRequestException(
          `Discount (${discount}) exceeds maximum 1% of total sale (${(Number(order.total_sale) * 0.01).toFixed(2)})`,
        );
      }

      const advancePayment = Number(order.payment);

      // Mark as delivered
      order.status = OrderStatus.DELIVERED;
      order.payment = advancePayment + cashReceived;
      order.due = Number(order.due) - totalReceived;
      order.delivered_at = new Date();
      order.delivered_by = { id: currentUserId } as UserEntity;
      order.discount = discount;

      await orderRepo.save(order);

      // Update customer totals
      const customerRepo = qr.manager.getRepository(CustomerEntity);
      await customerRepo.increment(
        { id: order.shop.id },
        'total_sale',
        order.total_sale,
      );
      await customerRepo.increment(
        { id: order.shop.id },
        'due_sale',
        order.due,
      );
      await customerRepo.increment({ id: order.shop.id }, 'due', order.due);
      await customerRepo.update(
        { id: order.shop.id },
        { last_order: new Date() },
      );

      // Update product stock. Quantities are summed per product (a paid and a
      // free line can share one), and the decrement only succeeds while enough
      // stock remains, so stock can't go negative under concurrent deliveries.
      const productRepo = qr.manager.getRepository(ProductEntity);
      const qtyByProduct = new Map<number, number>();
      for (const item of order.products) {
        qtyByProduct.set(
          item.product_id,
          (qtyByProduct.get(item.product_id) ?? 0) + Number(item.qty),
        );
      }
      for (const [productId, qty] of qtyByProduct) {
        const result = await productRepo
          .createQueryBuilder()
          .update(ProductEntity)
          .set({
            current_stock: () => 'current_stock - :qty',
            sold: () => 'sold + :qty',
          })
          .where('id = :productId AND current_stock >= :qty', {
            productId,
            qty,
          })
          .execute();
        if (!result.affected) {
          throw new BadRequestException(
            `Product #${productId} has insufficient stock`,
          );
        }
      }

      // Update user stats
      const userRepo = qr.manager.getRepository(UserEntity);
      await userRepo.increment({ id: currentUserId }, 'delivered_order', 1);
      if (cashReceived > 0) {
        await userRepo.increment(
          { id: currentUserId },
          'have_money',
          cashReceived,
        );
      }
      // The creator row can be gone (relation is ON DELETE SET NULL).
      const creatorId = order.created_by?.id;
      if (creatorId) {
        await userRepo.increment(
          { id: creatorId },
          'total_sale',
          order.total_sale,
        );
        await userRepo.increment({ id: creatorId }, 'due_sale', order.due);
        if (advancePayment > 0) {
          await userRepo.increment(
            { id: creatorId },
            'have_money',
            advancePayment,
          );
        }
      }

      // Update sales targets
      await this.updateSalesTargets(order, discount, currentUserId, qr.manager);

      // Update cash reports
      await this.reportService.updateCashReport(
        'total_sale',
        Number(order.total_sale),
        qr.manager,
      );
      await this.reportService.updateCashReport(
        'due_sale',
        Number(order.due),
        qr.manager,
      );

      // Auto-create discount expense if applicable
      if (discount > 0) {
        await this.updateDiscountToExpense(
          qr,
          orderId,
          discount,
          currentUserId,
          order,
          notes,
        );
      }

      // Update stock reports per product
      for (const [productId, qty] of qtyByProduct) {
        const product = await productRepo.findOne({
          where: { id: productId },
        });
        if (product) {
          await this.reportService.updateStockReport(
            productId,
            qty,
            0,
            Number(product.current_stock),
            qr.manager,
          );
        }
      }

      await qr.commitTransaction();

      return {
        success: true,
        message: 'Order delivered successfully',
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async collectPayment(
    orderId: number,
    payload: CollectPaymentDto,
    currentUserId: number,
  ) {
    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();

    try {
      const orderRepo = qr.manager.getRepository(OrderEntity);
      // Lock so two concurrent collections can't both pass the due check
      // against the same stale value.
      await this.lockOrder(orderRepo, orderId);
      const order = await orderRepo.findOne({
        where: { id: orderId },
        relations: { shop: true, delivered_by: true },
      });
      if (!order) throw new NotFoundException('Order not found');

      if (order.status !== OrderStatus.DELIVERED) {
        throw new BadRequestException(
          'Order must be delivered before collecting payment',
        );
      }

      const collectionAmount = payload.amount;
      const discountAmount = payload.discount ?? 0;
      const orderDue = Number(order.due);
      const totalReceived = collectionAmount + discountAmount;

      if (collectionAmount > orderDue) {
        throw new BadRequestException(
          `Collection amount (${collectionAmount}) exceeds remaining due (${orderDue})`,
        );
      }

      if (totalReceived > orderDue) {
        throw new BadRequestException(
          `Total received (${totalReceived}) exceeds remaining due (${orderDue})`,
        );
      }

      // Discount cannot exceed 1% of total sale
      if (discountAmount > 0) {
        if (orderDue < 0) {
          throw new BadRequestException(
            'Cannot apply discount to an order with no due amount',
          );
        } else if (orderDue > collectionAmount + discountAmount) {
          throw new BadRequestException(
            'Discount can only be applied to the amount being collected in this transaction',
          );
        }
        const maxDiscount = Number(order.total_sale) * 0.01;
        if (discountAmount > maxDiscount) {
          throw new BadRequestException(
            `Discount (${discountAmount}) exceeds maximum 1% of total sale (${maxDiscount.toFixed(2)})`,
          );
        }
      }

      // Create collection record
      const collectionRepo = qr.manager.getRepository(CollectionEntity);
      const collection = collectionRepo.create({
        order,
        receiver: { id: currentUserId } as UserEntity,
        amount: collectionAmount,
        discount: discountAmount,
        notes: payload.notes,
      });
      await collectionRepo.save(collection);

      // Update order
      order.payment = Number(order.payment) + collectionAmount;
      order.discount = Number(order.discount) + discountAmount;
      order.due = Number(order.due) - totalReceived;
      await orderRepo.save(order);

      // Update customer
      const customerRepo = qr.manager.getRepository(CustomerEntity);
      await customerRepo.increment(
        { id: order.shop.id },
        'collection',
        collectionAmount + discountAmount,
      );
      if (discountAmount > 0) {
        await customerRepo.increment(
          { id: order.shop.id },
          'discount',
          discountAmount,
        );
      }
      await customerRepo.decrement({ id: order.shop.id }, 'due', totalReceived);

      // Update receiver user balance
      if (collectionAmount > 0) {
        const userRepo = qr.manager.getRepository(UserEntity);
        await userRepo.increment(
          { id: currentUserId },
          'have_money',
          collectionAmount,
        );
        await userRepo.increment(
          { id: currentUserId },
          'due_collection',
          collectionAmount,
        );
      }

      // Update cash reports. The discount settles part of the due just like
      // cash does (it is booked as an expense below), so it counts toward
      // collection - otherwise closing cash would drop by the discount.
      await this.reportService.updateCashReport(
        'collection',
        collectionAmount + discountAmount,
        qr.manager,
      );

      // Auto-create discount expense if applicable
      if (discountAmount > 0) {
        await this.updateDiscountToExpense(
          qr,
          orderId,
          discountAmount,
          currentUserId,
          order,
          payload.notes,
        );
      }

      await qr.commitTransaction();

      return {
        success: true,
        message: 'Payment collected successfully',
        data: {
          collection_id: collection.id,
          remaining_due: order.due,
        },
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async deleteOrder(orderId: number) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const order = await orderRepo.findOne({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');

    if (order.status === OrderStatus.DELIVERED) {
      throw new BadRequestException('Cannot delete a delivered order');
    }

    const result = await orderRepo.softDelete({ id: orderId });
    if (result.affected === 0) {
      throw new NotImplementedException('Something went wrong');
    }

    return {
      success: true,
      message: 'Order deleted successfully',
    };
  }

  async getMyCollections(currentUserId: number) {
    const collectionRepo =
      await this.tenantDbService.getRepository(CollectionEntity);

    const collections = await collectionRepo.find({
      where: { receiver: { id: currentUserId } },
      relations: { order: { shop: true } },
      select: {
        id: true,
        amount: true,
        discount: true,
        notes: true,
        created_at: true,
        order: {
          id: true,
          total_sale: true,
          due: true,
          shop: { id: true, shop_name: true },
        },
      },
      order: { created_at: 'DESC' },
      take: 50,
    });

    return {
      success: true,
      message: 'Collections fetched successfully',
      data: collections,
    };
  }

  async approvePendingOrder(orderId: number) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const order = await orderRepo.findOne({
      where: { id: orderId },
      relations: { products: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException('Only pending orders can be approved');
    }

    order.status = OrderStatus.UNDELIVERED;
    await orderRepo.save(order);

    return {
      success: true,
      message: 'Order approved successfully',
      data: order,
    };
  }

  // --- Private helpers ---

  /** SELECT ... FOR UPDATE on the order row, inside the caller's transaction. */
  private async lockOrder(orderRepo: Repository<OrderEntity>, orderId: number) {
    const locked = await orderRepo.findOne({
      where: { id: orderId },
      select: { id: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (!locked) throw new NotFoundException('Order not found');
  }

  /**
   * Credits the delivered sale to sales targets. Per the PRD the credit is
   * split 50/50 between the order creator and the delivery user (all of it
   * when they are the same person). Only RUNNING targets whose date range
   * covers today are credited, and the increment is atomic.
   */
  private async updateSalesTargets(
    order: OrderEntity,
    discount: number,
    deliveryUserId: number,
    manager: EntityManager,
  ) {
    const totalSale = Number(order.total_sale) - discount;

    // Apply customer commission percentage to determine achievable amount
    // e.g. commission=60 means 60% of total_sale counts toward target
    const customerCommission = Number(order.shop?.commission ?? 100);
    const achievableAmount = Math.round((totalSale * customerCommission) / 100);

    if (achievableAmount <= 0) return;

    const creatorId = order.created_by?.id;
    const credits = new Map<number, number>();
    if (!creatorId || creatorId === deliveryUserId) {
      credits.set(deliveryUserId, achievableAmount);
    } else {
      const deliveryShare = Math.floor(achievableAmount / 2);
      credits.set(deliveryUserId, deliveryShare);
      credits.set(creatorId, achievableAmount - deliveryShare);
    }

    const targetRepo = manager.getRepository(Target);
    const now = new Date();
    for (const [userId, amount] of credits) {
      if (amount <= 0) continue;
      const target = await targetRepo.findOne({
        where: {
          user: { id: userId },
          status: CommissionStatus.RUNNING,
          start_date: LessThanOrEqual(now),
          end_date: MoreThanOrEqual(now),
        },
        select: { id: true },
      });
      if (target) {
        await targetRepo.increment({ id: target.id }, 'achived_amnt', amount);
      }
    }
  }

  private async updateDiscountToExpense(
    qr: QueryRunner,
    orderId: number,
    discountAmount: number,
    currentUserId: number,
    order: OrderEntity,
    notes: string | undefined,
  ) {
    await this.reportService.updateCashReport(
      'expense',
      discountAmount,
      qr.manager,
    );
    const expenseCategoryRepo = qr.manager.getRepository<ExpenseCategoryEntity>(
      ExpenseCategoryEntity,
    );
    let discountCategory = await expenseCategoryRepo.findOne({
      where: { name: 'Discount' },
    });
    if (!discountCategory) {
      discountCategory = expenseCategoryRepo.create({
        name: 'Discount',
        description: 'Auto-created category for order discounts',
        created_by: { id: currentUserId } as UserEntity,
      });
      await expenseCategoryRepo.save(discountCategory);
    }
    const expenseRepo = qr.manager.getRepository<ExpenseEntity>(ExpenseEntity);
    const expense = expenseRepo.create({
      type: discountCategory,
      amount: discountAmount,
      status: ExpenseStatus.APPROVED,
      created_by: { id: currentUserId } as UserEntity,
      approved_by: { id: currentUserId } as UserEntity,
      approved_at: new Date(),
      note: `Auto-created discount from order #${orderId}`,
    });
    await expenseRepo.save(expense);

    // store discount amount in discount table
    const discountRepo = qr.manager.getRepository(DiscountEntity);
    const discount = discountRepo.create({
      order,
      amount: discountAmount,
      applied_by: { id: currentUserId },
      reason: notes,
    });
    await discountRepo.save(discount);
  }
}
