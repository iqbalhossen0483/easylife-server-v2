import { CustomerEntity } from '@/entites/customer.entity';
import { ExpenseCategoryEntity, ExpenseEntity } from '@/entites/expense.entity';
import { NotesEntity } from '@/entites/notes.entity';
import {
  CollectionEntity,
  DiscountEntity,
  OrderEntity,
  OrderProductEntity,
} from '@/entites/order.entity';
import { PendingCommissionEntity } from '@/entites/pending_commission.entity';
import { ProductEntity } from '@/entites/product.entity';
import {
  ProductionEntity,
  ProductionProductEntity,
} from '@/entites/production.entity';
import {
  PurchaseCollectionEntity,
  PurchaseEntity,
  PurchaseProductEntity,
} from '@/entites/purchase.entity';
import {
  DailyCashReportEntity,
  DailyStockReportEntity,
  MonthlyCashReportEntity,
  MonthlyStockReportEntity,
  YearlyCashReportEntity,
  YearlyStockReportEntity,
} from '@/entites/report.entity';
import { SupplierEntity } from '@/entites/supplier.entity';
import { Target } from '@/entites/target.entity';
import {
  PendingBalanceTransferEntity,
  TransactionEntity,
} from '@/entites/transaction.entity';
import { UserEntity } from '@/entites/user.entity';
import { MoneyColumnsToDecimal1785000000000 } from './tenant-migrations/1785000000000-MoneyColumnsToDecimal';
import { FixPurchaseTimestamps1785000000100 } from './tenant-migrations/1785000000100-FixPurchaseTimestamps';
import { UniqueReportKeys1785000000200 } from './tenant-migrations/1785000000200-UniqueReportKeys';
import { AddUserRefreshToken1785000000300 } from './tenant-migrations/1785000000300-AddUserRefreshToken';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DataSource,
  EntityTarget,
  ObjectLiteral,
  QueryRunner,
  Repository,
} from 'typeorm';

export const TENANT_ENTITIES = [
  UserEntity,
  Target,
  NotesEntity,
  ExpenseCategoryEntity,
  ExpenseEntity,
  CustomerEntity,
  ProductEntity,
  SupplierEntity,
  OrderEntity,
  OrderProductEntity,
  CollectionEntity,
  PurchaseEntity,
  PurchaseProductEntity,
  PurchaseCollectionEntity,
  ProductionEntity,
  ProductionProductEntity,
  PendingCommissionEntity,
  TransactionEntity,
  PendingBalanceTransferEntity,
  DailyCashReportEntity,
  MonthlyCashReportEntity,
  YearlyCashReportEntity,
  DailyStockReportEntity,
  MonthlyStockReportEntity,
  YearlyStockReportEntity,
  DiscountEntity,
];

/** Applied to every tenant database on its first connection, in order. */
export const TENANT_MIGRATIONS = [
  MoneyColumnsToDecimal1785000000000,
  FixPurchaseTimestamps1785000000100,
  UniqueReportKeys1785000000200,
  AddUserRefreshToken1785000000300,
];

@Injectable()
export class TenantConnectionManager implements OnModuleDestroy {
  private dataSources = new Map<string, DataSource>();
  private initLocks = new Map<string, Promise<DataSource>>();

  constructor(private readonly configService: ConfigService) {}

  async getDataSource(dbName: string): Promise<DataSource> {
    // Return cached if initialized
    const cached = this.dataSources.get(dbName);
    if (cached?.isInitialized) return cached;

    // Prevent duplicate initialization (race condition guard)
    const existingLock = this.initLocks.get(dbName);
    if (existingLock) return existingLock;

    const initPromise = this.createDataSource(dbName);
    this.initLocks.set(dbName, initPromise);

    try {
      const ds = await initPromise;
      return ds;
    } finally {
      this.initLocks.delete(dbName);
    }
  }

  private async createDataSource(dbName: string): Promise<DataSource> {
    const isProd = this.configService.get<string>('NODE_ENV') === 'production';

    const dataSource = new DataSource({
      type: 'postgres',
      host: this.configService.get<string>('DB_HOST'),
      port: this.configService.get<number>('DB_PORT'),
      username: this.configService.get<string>('DB_USERNAME'),
      password: this.configService.get<string>('DB_PASS'),
      database: dbName,
      entities: TENANT_ENTITIES,
      migrations: TENANT_MIGRATIONS,
      // Never let initialize() synchronize: it would run before the migrations
      // and drop/re-create columns whose type changed (losing their data).
      synchronize: false,
      extra: {
        max: 10,
        min: 2,
        idleTimeoutMillis: 30000,
      },
    });

    await dataSource.initialize();
    try {
      // Migrations first (they convert data in place), then - outside
      // production - synchronize to create anything that is still missing.
      await dataSource.runMigrations({ transaction: 'each' });
      if (!isProd) await dataSource.synchronize();
    } catch (err) {
      await dataSource.destroy();
      throw err;
    }
    this.dataSources.set(dbName, dataSource);
    return dataSource;
  }

  async getRepository<T extends ObjectLiteral>(
    dbName: string,
    entity: EntityTarget<T>,
  ): Promise<Repository<T>> {
    const ds = await this.getDataSource(dbName);
    return ds.getRepository<T>(entity);
  }

  async createQueryRunner(dbName: string): Promise<QueryRunner> {
    const ds = await this.getDataSource(dbName);
    return ds.createQueryRunner();
  }

  async onModuleDestroy() {
    const closePromises: Promise<void>[] = [];
    for (const [, ds] of this.dataSources) {
      if (ds.isInitialized) {
        closePromises.push(ds.destroy());
      }
    }
    await Promise.allSettled(closePromises);
    this.dataSources.clear();
  }
}
