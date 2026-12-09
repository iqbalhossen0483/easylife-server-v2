import {
  Index,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { MONEY_COLUMN } from './columns';
import { ProductEntity } from './product.entity';

@Entity('daily_cash_report')
@Index('UQ_daily_cash_report_date', ['date'], { unique: true })
export class DailyCashReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  // pg returns 'date' columns as 'YYYY-MM-DD' strings
  @Column({ type: 'date' })
  date!: string;

  @Column(MONEY_COLUMN)
  opening!: number;

  @Column(MONEY_COLUMN)
  closing!: number;

  @Column(MONEY_COLUMN)
  total_sale!: number;

  @Column(MONEY_COLUMN)
  due_sale!: number;

  @Column(MONEY_COLUMN)
  collection!: number;

  @Column(MONEY_COLUMN)
  expense!: number;

  @Column(MONEY_COLUMN)
  purchase!: number;

  @Column(MONEY_COLUMN)
  market_due!: number;

  @Column(MONEY_COLUMN)
  cash_in!: number;

  @Column(MONEY_COLUMN)
  payment!: number;
}

@Entity('monthly_cash_report')
@Index('UQ_monthly_cash_report_year_month', ['year', 'month'], { unique: true })
export class MonthlyCashReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  month!: number;

  @Column({ type: 'int' })
  year!: number;

  @Column(MONEY_COLUMN)
  opening!: number;

  @Column(MONEY_COLUMN)
  closing!: number;

  @Column(MONEY_COLUMN)
  total_sale!: number;

  @Column(MONEY_COLUMN)
  due_sale!: number;

  @Column(MONEY_COLUMN)
  collection!: number;

  @Column(MONEY_COLUMN)
  expense!: number;

  @Column(MONEY_COLUMN)
  purchase!: number;

  @Column(MONEY_COLUMN)
  market_due!: number;

  @Column(MONEY_COLUMN)
  cash_in!: number;

  @Column(MONEY_COLUMN)
  payment!: number;
}

@Entity('yearly_cash_report')
@Index('UQ_yearly_cash_report_year', ['year'], { unique: true })
export class YearlyCashReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  year!: number;

  @Column(MONEY_COLUMN)
  opening!: number;

  @Column(MONEY_COLUMN)
  closing!: number;

  @Column(MONEY_COLUMN)
  total_sale!: number;

  @Column(MONEY_COLUMN)
  due_sale!: number;

  @Column(MONEY_COLUMN)
  collection!: number;

  @Column(MONEY_COLUMN)
  expense!: number;

  @Column(MONEY_COLUMN)
  purchase!: number;

  @Column(MONEY_COLUMN)
  market_due!: number;

  @Column(MONEY_COLUMN)
  cash_in!: number;

  @Column(MONEY_COLUMN)
  payment!: number;
}

@Entity('daily_stock_report')
@Index('UQ_daily_stock_report_date_product', ['date', 'product'], {
  unique: true,
})
export class DailyStockReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  // pg returns 'date' columns as 'YYYY-MM-DD' strings
  @Column({ type: 'date' })
  date!: string;

  @ManyToOne(() => ProductEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: ProductEntity;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  total_sold!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  remaining_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  previous_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  purchased!: number;
}

@Entity('monthly_stock_report')
@Index(
  'UQ_monthly_stock_report_year_month_product',
  ['year', 'month', 'product'],
  {
    unique: true,
  },
)
export class MonthlyStockReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  month!: number;

  @Column({ type: 'int' })
  year!: number;

  @ManyToOne(() => ProductEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: ProductEntity;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  total_sold!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  remaining_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  previous_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  purchased!: number;
}

@Entity('yearly_stock_report')
@Index('UQ_yearly_stock_report_year_product', ['year', 'product'], {
  unique: true,
})
export class YearlyStockReportEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  year!: number;

  @ManyToOne(() => ProductEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: ProductEntity;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  total_sold!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  remaining_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  previous_stock!: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  purchased!: number;
}
