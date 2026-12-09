import { ColumnOptions, ValueTransformer } from 'typeorm';

/**
 * Postgres returns numeric/decimal columns as strings. This keeps money values
 * as JS numbers on read, so API responses and arithmetic stay numeric.
 */
export const numericTransformer: ValueTransformer = {
  to: (value: unknown) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};

/** Money amount: two decimal places, matching orders/expenses/transactions. */
export const MONEY_COLUMN: ColumnOptions = {
  type: 'decimal',
  precision: 12,
  scale: 2,
  default: 0,
  transformer: numericTransformer,
};
