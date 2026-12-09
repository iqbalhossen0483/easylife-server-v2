import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One report row per period (and per product for stock reports).
 *
 * Report rows used to be created with find-then-insert, so two concurrent
 * writers (or the midnight cron racing the first sale of the day) could both
 * create a row for the same period. Reads then picked one of them at random.
 *
 * Existing duplicates are merged into the oldest row (movements summed,
 * closing recomputed) before the unique indexes are added. The index names
 * match the @Index decorators in report.entity.ts.
 */
const CASH_TABLES: { table: string; key: string[]; index: string }[] = [
  {
    table: 'daily_cash_report',
    key: ['date'],
    index: 'UQ_daily_cash_report_date',
  },
  {
    table: 'monthly_cash_report',
    key: ['year', 'month'],
    index: 'UQ_monthly_cash_report_year_month',
  },
  {
    table: 'yearly_cash_report',
    key: ['year'],
    index: 'UQ_yearly_cash_report_year',
  },
];

const STOCK_TABLES: { table: string; key: string[]; index: string }[] = [
  {
    table: 'daily_stock_report',
    key: ['date', 'product_id'],
    index: 'UQ_daily_stock_report_date_product',
  },
  {
    table: 'monthly_stock_report',
    key: ['year', 'month', 'product_id'],
    index: 'UQ_monthly_stock_report_year_month_product',
  },
  {
    table: 'yearly_stock_report',
    key: ['year', 'product_id'],
    index: 'UQ_yearly_stock_report_year_product',
  },
];

const CASH_MOVEMENTS = [
  'total_sale',
  'due_sale',
  'collection',
  'expense',
  'purchase',
  'market_due',
  'cash_in',
  'payment',
];

const q = (col: string) => `"${col}"`;
const sameKey = (key: string[], a: string, b: string) =>
  key.map((c) => `${a}.${q(c)} = ${b}.${q(c)}`).join(' AND ');

export class UniqueReportKeys1785000000200 implements MigrationInterface {
  name = 'UniqueReportKeys1785000000200';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, key, index } of CASH_TABLES) {
      // Fresh tenant: the table is created by synchronize, with the index.
      if (!(await queryRunner.hasTable(table))) continue;
      const keyList = key.map(q).join(', ');

      await queryRunner.query(`
        UPDATE ${q(table)} k SET
          ${CASH_MOVEMENTS.map((c) => `${q(c)} = s.${q(c)}`).join(',\n          ')},
          "closing" = k."opening" + s."total_sale" - s."due_sale"
                    + s."collection" - s."payment" - s."expense" + s."cash_in"
        FROM (
          SELECT MIN(id) AS keep_id,
                 ${CASH_MOVEMENTS.map((c) => `SUM(${q(c)}) AS ${q(c)}`).join(', ')}
          FROM ${q(table)}
          GROUP BY ${keyList}
          HAVING COUNT(*) > 1
        ) s
        WHERE k.id = s.keep_id`);
      await queryRunner.query(
        `DELETE FROM ${q(table)} a USING ${q(table)} b
          WHERE ${sameKey(key, 'a', 'b')} AND a.id > b.id`,
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS ${q(index)} ON ${q(table)} (${keyList})`,
      );
    }

    for (const { table, key, index } of STOCK_TABLES) {
      if (!(await queryRunner.hasTable(table))) continue;
      const keyList = key.map(q).join(', ');

      // Keep the oldest row's previous_stock and the newest row's
      // remaining_stock; sum the movements. Rows without a product are left
      // alone (NULLs never conflict in a unique index).
      await queryRunner.query(`
        UPDATE ${q(table)} k SET
          "total_sold" = s.total_sold,
          "purchased" = s.purchased,
          "remaining_stock" = s.remaining_stock
        FROM (
          SELECT MIN(id) AS keep_id,
                 SUM("total_sold") AS total_sold,
                 SUM("purchased") AS purchased,
                 (ARRAY_AGG("remaining_stock" ORDER BY id DESC))[1] AS remaining_stock
          FROM ${q(table)}
          WHERE "product_id" IS NOT NULL
          GROUP BY ${keyList}
          HAVING COUNT(*) > 1
        ) s
        WHERE k.id = s.keep_id`);
      await queryRunner.query(
        `DELETE FROM ${q(table)} a USING ${q(table)} b
          WHERE ${sameKey(key, 'a', 'b')} AND a.id > b.id`,
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS ${q(index)} ON ${q(table)} (${keyList})`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Merged duplicates are not restored.
    for (const { index } of [...CASH_TABLES, ...STOCK_TABLES]) {
      await queryRunner.query(`DROP INDEX IF EXISTS ${q(index)}`);
    }
  }
}
