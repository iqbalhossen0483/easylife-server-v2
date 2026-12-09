import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';

export class PurchaseProductItemDto {
  @ApiProperty({ example: 1 })
  @IsNotEmpty({ message: 'Product id is required' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 0 }, { message: 'Product id must be a number' })
  product_id!: number;

  @ApiProperty({ example: 100 })
  @IsNotEmpty({ message: 'Quantity is required' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 0 }, { message: 'Quantity must be a number' })
  @Min(1, { message: 'Quantity must be at least 1' })
  qty!: number;

  @ApiProperty({ example: 200 })
  @IsNotEmpty({ message: 'Price is required' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Price must be a number' })
  @Min(0, { message: 'Price cannot be negative' })
  price!: number;

  @ApiProperty({ example: 20000 })
  @IsNotEmpty({ message: 'Total is required' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Total must be a number' })
  @Min(0, { message: 'Total cannot be negative' })
  total!: number;
}

export class CreatePurchaseDto {
  @ApiProperty({ example: 1 })
  @IsNotEmpty({ message: 'Supplier id is required' })
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 0 },
    { message: 'Supplier id must be a number' },
  )
  supplier_id!: number;

  @ApiProperty({ type: [PurchaseProductItemDto] })
  @IsArray({ message: 'Products must be an array' })
  @ArrayNotEmpty({ message: 'At least one product is required' })
  @ValidateNested({ each: true })
  @Transform(({ value }: { value: string }) => {
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value) as PurchaseProductItemDto[];
        return plainToInstance(PurchaseProductItemDto, parsed);
      } catch (error) {
        return plainToInstance(PurchaseProductItemDto, value);
      }
    }
    return plainToInstance(PurchaseProductItemDto, value);
  })
  @Type(() => PurchaseProductItemDto)
  products!: PurchaseProductItemDto[];

  @ApiProperty({ example: 20000 })
  @IsNotEmpty({ message: 'Total amount is required' })
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Total amount must be a number' },
  )
  @Min(0.01, { message: 'Total amount must be greater than 0' })
  total_amount!: number;

  @ApiPropertyOptional({ example: 15000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Payment must be a number' })
  @Min(0, { message: 'Payment cannot be negative' })
  payment?: number;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Discount must be a number' })
  @Min(0, { message: 'Discount cannot be negative' })
  discount?: number;

  @ApiPropertyOptional({ example: 'Bank transfer' })
  @IsOptional()
  payment_info?: string;
}

export class PaySupplierDto {
  @ApiProperty({ example: 5000 })
  @IsNotEmpty({ message: 'Amount is required' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Amount must be a number' })
  @Min(1, { message: 'Amount must be at least 1' })
  amount!: number;

  @ApiPropertyOptional({ example: 'Remaining balance paid' })
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({ type: 'string' })
  // Set server-side from the uploaded file only; a client-sent string is dropped.
  @Transform(() => undefined)
  @IsOptional()
  file?: string;
}

export class GetAllPurchaseDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false }, { message: 'Page must be a number' })
  page?: number;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false }, { message: 'Limit must be a number' })
  limit?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 0 },
    { message: 'Supplier id must be a number' },
  )
  supplier_id?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean({ message: 'Has due must be a boolean' })
  has_due?: boolean;
}
