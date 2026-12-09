import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * User balances and cash reports were `integer` while orders, expenses and
 * transactions are `numeric(12,2)`, so fractional amounts were rounded.
 * Converts them in place (no data loss: every integer fits numeric(12,2)).
 *
 * Idempotent and safe on a fresh database: tables or columns that don't exist
 * yet, or are already numeric, are skipped (synchronize creates them later).
 */
const MONEY_COLUMNS: Record<string, string[]> = {
  users: [
    'total_sale',
    'due_sale',
    'due_collection',
    'get_salary',
    'incentive',
    'have_money',
    'debt',
  ],
  daily_cash_report: [
    'opening',
    'closing',
    'total_sale',
    'due_sale',
    'collection',
    'expense',
    'purchase',
    'market_due',
    'cash_in',
    'payment',
  ],
};
MONEY_COLUMNS.monthly_cash_report = MONEY_COLUMNS.daily_cash_report;
MONEY_COLUMNS.yearly_cash_report = MONEY_COLUMNS.daily_cash_report;

async function integerColumns(
  queryRunner: QueryRunner,
  table: string,
  columns: string[],
): Promise<string[]> {
  const rows = (await queryRunner.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = $1
        AND column_name = ANY($2)
        AND data_type = 'integer'`,
    [table, columns],
  )) as { column_name: string }[];
  return rows.map((r) => r.column_name);
}

export class MoneyColumnsToDecimal1785000000000 implements MigrationInterface {
  name = 'MoneyColumnsToDecimal1785000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, columns] of Object.entries(MONEY_COLUMNS)) {
      const toConvert = await integerColumns(queryRunner, table, columns);
      if (toConvert.length === 0) continue;
      const alters = toConvert
        .map(
          (c) =>
            `ALTER COLUMN "${c}" TYPE numeric(12,2) USING "${c}"::numeric(12,2)`,
        )
        .join(', ');
      await queryRunner.query(`ALTER TABLE "${table}" ${alters}`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Rounds any fractional amounts back to whole numbers.
    for (const [table, columns] of Object.entries(MONEY_COLUMNS)) {
      if (!(await queryRunner.hasTable(table))) continue;
      const alters = columns
        .map((c) => `ALTER COLUMN "${c}" TYPE integer USING round("${c}")`)
        .join(', ');
      await queryRunner.query(`ALTER TABLE "${table}" ${alters}`);
    }
  }
}
