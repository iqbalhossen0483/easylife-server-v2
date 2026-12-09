import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { CustomerEntity } from '@/entites/customer.entity';
import { ExpenseEntity, ExpenseStatus } from '@/entites/expense.entity';
import { OrderEntity, OrderStatus } from '@/entites/order.entity';
import { ProductEntity } from '@/entites/product.entity';
import {
  DailyCashReportEntity,
  DailyStockReportEntity,
  MonthlyCashReportEntity,
  YearlyCashReportEntity,
} from '@/entites/report.entity';
import { TransactionEntity } from '@/entites/transaction.entity';
import { Designation, UserEntity } from '@/entites/user.entity';
import {
  betweenBusinessDays,
  businessDay,
  isDateStr,
  shiftDateStr,
} from '@/utils/business-date';
import { BadRequestException, Injectable } from '@nestjs/common';
import { FindOptionsWhere } from 'typeorm';
import { CashReportMethod } from './report.dto';

/** Admins may look back this far in daily cash reports. */
const ADMIN_DAILY_HISTORY_MONTHS = 2;

@Injectable()
export class ReportService {
  constructor(private readonly tenantDbService: TenantDatabaseService) {}

  async getDashboard() {
    const today = businessDay().dateStr;

    const [orderRepo, customerRepo, userRepo, productRepo] = await Promise.all([
      this.tenantDbService.getRepository(OrderEntity),
      this.tenantDbService.getRepository(CustomerEntity),
      this.tenantDbService.getRepository(UserEntity),
      this.tenantDbService.getRepository(ProductEntity),
    ]);

    const todayOrders = await orderRepo.find({
      where: {
        delivered_at: betweenBusinessDays(today, today),
        status: OrderStatus.DELIVERED,
      },
    });

    let todayTotalSale = 0;
    let todayCashSale = 0;
    let todayDueSale = 0;

    for (const o of todayOrders) {
      todayTotalSale += Number(o.total_sale);
      todayCashSale += Number(o.payment);
      todayDueSale += Number(o.due);
    }

    // total reports
    const [
      undeliveredCount,
      totalOrders,
      totalDelivered,
      totalPending,
      totalCustomers,
      totalUsers,
      totalProducts,
    ] = await Promise.all([
      orderRepo.count({
        where: { status: OrderStatus.UNDELIVERED },
      }),
      orderRepo.count(),
      orderRepo.count({
        where: { status: OrderStatus.DELIVERED },
      }),
      orderRepo.count({
        where: { status: OrderStatus.PENDING },
      }),
      customerRepo.count(),
      userRepo.count(),
      productRepo.count(),
    ]);

    return {
      success: true,
      message: 'Dashboard data fetched',
      data: {
        today: {
          total_sale: todayTotalSale,
          cash_sale: todayCashSale,
          due_sale: todayDueSale,
          total_orders: todayOrders.length,
        },
        undelivered_orders: undeliveredCount,
        total_orders: totalOrders,
        total_delivered: totalDelivered,
        total_pending: totalPending,
        total_customers: totalCustomers,
        total_users: totalUsers,
        total_products: totalProducts,
      },
    };
  }

  async getCashReport(
    method: CashReportMethod,
    value?: string,
    designation?: Designation,
  ) {
    const today = businessDay();

    if (method === 'date') {
      const date = value ?? today.dateStr;
      if (!isDateStr(date)) {
        throw new BadRequestException('Date must be in YYYY-MM-DD format');
      }
      // super_admin sees all history; admin only the last 2 months of daily
      // reports (same split as the chart endpoint). This was inverted before:
      // only super_admin was restricted.
      if (designation !== Designation.SUPER_ADMIN) {
        const [y, m, d] = today.dateStr.split('-').map(Number);
        const earliest = new Date(
          Date.UTC(y, m - 1 - ADMIN_DAILY_HISTORY_MONTHS, d),
        )
          .toISOString()
          .slice(0, 10);
        if (date < earliest) {
          throw new BadRequestException(
            'You cannot view reports older than 2 months',
          );
        }
      }

      const repo = await this.tenantDbService.getRepository(
        DailyCashReportEntity,
      );
      const report = await repo.findOne({ where: { date } });
      const dailyReportTemplate = repo.create({
        id: 0,
        date,
        opening: 0,
        total_sale: 0,
        due_sale: 0,
        collection: 0,
        cash_in: 0,
        expense: 0,
        payment: 0,
        market_due: 0,
        purchase: 0,
        closing: 0,
      });

      return {
        success: true,
        message: 'Daily cash report',
        data: report ?? dailyReportTemplate,
      };
    }

    if (method === 'month') {
      const repo = await this.tenantDbService.getRepository(
        MonthlyCashReportEntity,
      );
      if (value && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
        throw new BadRequestException('Month must be in YYYY-MM format');
      }
      const [y, m] = value
        ? value.split('-').map(Number)
        : [today.year, today.month];
      const report = await repo.findOne({ where: { year: y, month: m } });
      const monthlyReportTemplate = repo.create({
        id: 0,
        year: y,
        month: m,
        opening: 0,
        total_sale: 0,
        due_sale: 0,
        collection: 0,
        cash_in: 0,
        expense: 0,
        payment: 0,
        market_due: 0,
        purchase: 0,
        closing: 0,
      });
      return {
        success: true,
        message: 'Monthly cash report',
        data: report ?? monthlyReportTemplate,
      };
    }

    const repo = await this.tenantDbService.getRepository(
      YearlyCashReportEntity,
    );
    if (value && !/^\d{4}$/.test(value)) {
      throw new BadRequestException('Year must be in YYYY format');
    }
    const year = value ? Number(value) : today.year;
    const report = await repo.findOne({ where: { year } });
    const yearlyReportTemplate = repo.create({
      id: 0,
      year,
      opening: 0,
      total_sale: 0,
      due_sale: 0,
      collection: 0,
      cash_in: 0,
      expense: 0,
      payment: 0,
      market_due: 0,
      purchase: 0,
      closing: 0,
    });
    return {
      success: true,
      message: 'Yearly cash report',
      data: report ?? yearlyReportTemplate,
    };
  }

  async getUndeliveredOrders() {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const orders = await orderRepo.find({
      where: { status: OrderStatus.UNDELIVERED },
      relations: { shop: true, delivered_by: true },
      select: {
        shop: { id: true, shop_name: true, phone: true },
        delivered_by: { id: true, name: true },
      },
      order: { created_at: 'DESC' },
    });

    return {
      success: true,
      message: 'Undelivered orders fetched',
      data: orders,
    };
  }

  async getChartData(days: number = 30) {
    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);
    const today = businessDay().dateStr;
    const from = shiftDateStr(today, -(days - 1)); // `days` days incl. today

    // Sales count on the day they were delivered (as in the cash report and
    // the dashboard), not the day the order was created.
    const chart_data = await orderRepo
      .createQueryBuilder('order')
      .select("TO_CHAR(order.delivered_at, 'YYYY-MM-DD')", 'date')
      .addSelect('SUM(order.total_sale)', 'total_sale')
      .where({ delivered_at: betweenBusinessDays(from, today) })
      .andWhere('order.status = :status', { status: OrderStatus.DELIVERED })
      .groupBy("TO_CHAR(order.delivered_at, 'YYYY-MM-DD')")
      .orderBy('date', 'ASC')
      .getRawMany();

    return {
      success: true,
      message: 'Chart data fetched',
      data: chart_data.map((row: { date: string; total_sale: string }) => ({
        date: row.date,
        total_sale: Number(row.total_sale),
      })),
    };
  }

  async getPieChartData(start_date?: string, end_date?: string) {
    const expenseRepo = await this.tenantDbService.getRepository(ExpenseEntity);

    const qb = expenseRepo
      .createQueryBuilder('expense')
      .innerJoin('expense.type', 'type')
      .select('type.name', 'category')
      .addSelect('SUM(expense.amount)', 'total')
      .where('expense.status = :status', { status: ExpenseStatus.APPROVED });

    if (start_date || end_date) {
      qb.andWhere({
        created_at: betweenBusinessDays(
          start_date ?? end_date!,
          end_date ?? start_date!,
        ),
      });
    }

    const pie_data = await qb.groupBy('type.name').getRawMany();

    return {
      success: true,
      message: 'Pie chart data fetched',
      data: pie_data.map((row: { category: string; total: string }) => ({
        category: row.category,
        total: Number(row.total),
      })),
    };
  }

  async getProductChartData() {
    const productRepo = await this.tenantDbService.getRepository(ProductEntity);
    const products = await productRepo.find({
      select: {
        id: true,
        name: true,
        sold: true,
        current_stock: true,
        purchased: true,
      },
      order: { sold: 'DESC' },
      take: 20,
    });

    return {
      success: true,
      message: 'Product chart data fetched',
      data: products,
    };
  }

  async getStockReport(date?: string, productId?: number) {
    const repo = await this.tenantDbService.getRepository(
      DailyStockReportEntity,
    );
    const where: FindOptionsWhere<DailyStockReportEntity> = {
      date: date ?? businessDay().dateStr,
    };
    if (productId) where.product = { id: productId };

    // Without the product relation the client got rows with no way to tell
    // which product each one is.
    const reports = await repo.find({
      where,
      relations: { product: true },
      select: { product: { id: true, name: true } },
      order: { id: 'ASC' },
    });

    return {
      success: true,
      message: 'Stock report fetched',
      data: reports,
    };
  }

  async getUserSalesActivity(userId: number, date?: string) {
    const targetDate = date ?? businessDay().dateStr;

    const orderRepo = await this.tenantDbService.getRepository(OrderEntity);

    const orders = await orderRepo.find({
      where: {
        delivered_by: { id: userId },
        status: OrderStatus.DELIVERED,
        delivered_at: betweenBusinessDays(targetDate, targetDate),
      },
      relations: { products: true, shop: true },
      select: {
        id: true,
        total_sale: true,
        payment: true,
        due: true,
        created_at: true,
        shop: { id: true, shop_name: true },
      },
    });

    // Aggregate product-wise sales
    const productSales: Record<
      string,
      {
        product_id: number;
        total_qty: number;
        total_amount: number;
      }
    > = {};

    for (const order of orders) {
      for (const item of order.products) {
        const key = String(item.product_id);
        if (!productSales[key]) {
          productSales[key] = {
            product_id: item.product_id,
            total_qty: 0,
            total_amount: 0,
          };
        }
        productSales[key].total_qty += Number(item.qty);
        productSales[key].total_amount += Number(item.total);
      }
    }

    return {
      success: true,
      message: 'User sales activity fetched',
      data: {
        user_id: userId,
        date: targetDate,
        total_orders: orders.length,
        total_sale: orders.reduce((s, o) => s + Number(o.total_sale), 0),
        orders,
        product_summary: Object.values(productSales),
      },
    };
  }

  async getTransactionHistory() {
    const txRepo = await this.tenantDbService.getRepository(TransactionEntity);

    const transactions = await txRepo.find({
      relations: { from_user: true, to_user: true },
      select: {
        from_user: { id: true, name: true },
        to_user: { id: true, name: true },
      },
      order: { created_at: 'DESC' },
      take: 50,
    });

    return {
      success: true,
      message: 'Transaction history fetched',
      data: transactions,
    };
  }
}
