import {
  DailyCashReportEntity,
  DailyStockReportEntity,
  MonthlyCashReportEntity,
  MonthlyStockReportEntity,
  YearlyCashReportEntity,
  YearlyStockReportEntity,
} from '@/entites/report.entity';
import { businessDay } from '@/utils/business-date';
import { Injectable } from '@nestjs/common';
import {
  EntityManager,
  EntityTarget,
  FindOptionsOrder,
  FindOptionsWhere,
  Repository,
} from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

export type CashField =
  | 'total_sale'
  | 'due_sale'
  | 'collection'
  | 'expense'
  | 'purchase'
  | 'cash_in'
  | 'payment';

/**
 * closing = opening + total_sale - due_sale + collection - payment - expense
 *           + cash_in
 * so each movement changes closing by +amount, -amount or not at all.
 */
const CLOSING_SIGN: Record<CashField, number> = {
  total_sale: 1,
  due_sale: -1,
  collection: 1,
  payment: -1,
  expense: -1,
  cash_in: 1,
  purchase: 0,
};

type CashRow = { id: number; closing: number };
type StockRow = { id: number; remaining_stock: number };

/**
 * Report writes must always run inside the caller's transaction, so the caller
 * passes its EntityManager (qr.manager). There is deliberately no fallback that
 * opens a connection of its own: an unreleased QueryRunner leaks a pooled
 * connection per call.
 *
 * Concurrency: each period row is unique (see UniqueReportKeys migration) and
 * created with INSERT ... ON CONFLICT DO NOTHING, so concurrent writers share
 * one row. Movements and closing are applied in a single UPDATE
 * (`col = col + :x`), so concurrent updates serialize on the row lock instead
 * of overwriting each other.
 */
@Injectable()
export class ReportUpdateService {
  async updateCashReport(field: CashField, amount: number, mgr: EntityManager) {
    amount = Number(amount);
    if (!amount) return;
    const { dateStr, month, year } = businessDay();
    const delta = amount * CLOSING_SIGN[field];

    await this.bumpCash(
      mgr,
      DailyCashReportEntity,
      { date: dateStr },
      { date: 'DESC' },
      field,
      amount,
      delta,
    );
    await this.bumpCash(
      mgr,
      MonthlyCashReportEntity,
      { year, month },
      { year: 'DESC', month: 'DESC' },
      field,
      amount,
      delta,
    );
    await this.bumpCash(
      mgr,
      YearlyCashReportEntity,
      { year },
      { year: 'DESC' },
      field,
      amount,
      delta,
    );
  }

  /** Make sure today's daily cash row exists (used by the midnight cron). */
  async ensureDailyCashReport(mgr: EntityManager): Promise<void> {
    const repo = mgr.getRepository(DailyCashReportEntity);
    await this.ensureCashRow(
      repo,
      { date: businessDay().dateStr },
      { date: 'DESC' },
    );
  }

  async updateStockReport(
    productId: number,
    soldQty: number,
    purchasedQty: number,
    remainingStock: number,
    mgr: EntityManager,
  ) {
    const sold = Number(soldQty);
    const purchased = Number(purchasedQty);
    const remaining = Number(remainingStock);
    const { dateStr, month, year } = businessDay();
    const product = { id: productId };

    await this.bumpStock(
      mgr.getRepository(DailyStockReportEntity),
      { date: dateStr, product },
      { date: 'DESC' },
      sold,
      purchased,
      remaining,
    );
    await this.bumpStock(
      mgr.getRepository(MonthlyStockReportEntity),
      { year, month, product },
      { year: 'DESC', month: 'DESC' },
      sold,
      purchased,
      remaining,
    );
    await this.bumpStock(
      mgr.getRepository(YearlyStockReportEntity),
      { year, product },
      { year: 'DESC' },
      sold,
      purchased,
      remaining,
    );
  }

  // ---------------------------------------------------------------- helpers

  private async bumpCash<T extends CashRow>(
    mgr: EntityManager,
    entity: EntityTarget<T>,
    key: FindOptionsWhere<T>,
    order: FindOptionsOrder<T>,
    field: CashField,
    amount: number,
    delta: number,
  ) {
    const repo = mgr.getRepository(entity);
    const id = await this.ensureCashRow(repo, key, order);
    await repo
      .createQueryBuilder()
      .update()
      .set({
        [field]: () => `"${field}" + :amount`,
        closing: () => `"closing" + :delta`,
      } as QueryDeepPartialEntity<T>)
      .where('id = :id', { id })
      .setParameters({ amount, delta })
      .execute();
  }

  /** Returns the id of the period row, creating it if needed. */
  private async ensureCashRow<T extends CashRow>(
    repo: Repository<T>,
    key: FindOptionsWhere<T>,
    order: FindOptionsOrder<T>,
  ): Promise<number> {
    const existing = await repo.findOne({ where: key });
    if (existing) return existing.id;

    // Opening = closing of the most recent period that has a row (a period
    // without activity has none, and must not reset the balance to 0).
    const [last] = await repo.find({ order, take: 1 });
    const opening = last ? Number(last.closing) : 0;

    await repo
      .createQueryBuilder()
      .insert()
      .values({
        ...key,
        opening,
        closing: opening,
      } as QueryDeepPartialEntity<T>)
      .orIgnore() // a concurrent writer created it first: use theirs
      .execute();

    const row = await repo.findOne({ where: key });
    if (!row)
      throw new Error(
        `Could not create report row in ${repo.metadata.tableName}`,
      );
    return row.id;
  }

  private async bumpStock<T extends StockRow>(
    repo: Repository<T>,
    key: FindOptionsWhere<T>,
    order: FindOptionsOrder<T>,
    sold: number,
    purchased: number,
    remaining: number,
  ) {
    let row = await repo.findOne({ where: key });
    if (!row) {
      const productKey = { product: (key as { product: unknown }).product };
      const last = await repo.findOne({
        where: productKey as FindOptionsWhere<T>,
        order,
      });
      const previous = last
        ? Number(last.remaining_stock)
        : remaining + sold - purchased;

      await repo
        .createQueryBuilder()
        .insert()
        .values({
          ...key,
          previous_stock: previous,
          total_sold: 0,
          purchased: 0,
          remaining_stock: remaining,
        } as QueryDeepPartialEntity<T>)
        .orIgnore()
        .execute();
      row = await repo.findOne({ where: key });
      if (!row) {
        throw new Error(
          `Could not create report row in ${repo.metadata.tableName}`,
        );
      }
    }

    await repo
      .createQueryBuilder()
      .update()
      .set({
        total_sold: () => `"total_sold" + :sold`,
        purchased: () => `"purchased" + :purchased`,
        remaining_stock: remaining,
      } as unknown as QueryDeepPartialEntity<T>)
      .where('id = :id', { id: row.id })
      .setParameters({ sold, purchased })
      .execute();
  }
}
