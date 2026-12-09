import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = 'Date must be in YYYY-MM-DD format';

export const CASH_REPORT_METHODS = ['date', 'month', 'year'] as const;
export type CashReportMethod = (typeof CASH_REPORT_METHODS)[number];

export class CashReportQueryDto {
  @ApiPropertyOptional({ enum: CASH_REPORT_METHODS, default: 'date' })
  @IsOptional()
  @IsIn(CASH_REPORT_METHODS, {
    message: 'Method must be one of date, month, year',
  })
  method: CashReportMethod = 'date';

  @ApiPropertyOptional({
    description: 'YYYY-MM-DD for date, YYYY-MM for month, YYYY for year',
    example: '2026-12-09',
  })
  @IsOptional()
  @Matches(/^\d{4}(-\d{2}(-\d{2})?)?$/, {
    message: 'Value must be YYYY, YYYY-MM or YYYY-MM-DD',
  })
  value?: string;
}

export class ChartQueryDto {
  @ApiPropertyOptional({ example: 30, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Days must be a whole number' })
  @Min(1, { message: 'Days must be at least 1' })
  @Max(366, { message: 'Days cannot exceed 366' })
  days: number = 30;
}

export class DateRangeQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  start_date?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  end_date?: string;
}

export class StockReportQueryDto {
  @ApiPropertyOptional({ example: '2026-12-09' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  date?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Product id must be a number' })
  @Min(1, { message: 'Product id must be a number' })
  product_id?: number;
}

export class UserSalesQueryDto {
  @ApiPropertyOptional({ example: 2 })
  @IsNotEmpty({ message: 'User id is required' })
  @Type(() => Number)
  @IsInt({ message: 'User id must be a number' })
  @Min(1, { message: 'User id must be a number' })
  user_id!: number;

  @ApiPropertyOptional({ example: '2026-12-09' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  date?: string;
}
