import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PurchaseEntity declared `updated_at` and `deleted_at` as @CreateDateColumn,
 * so every purchase got `deleted_at = now()` on insert and soft delete never
 * worked. The entity now uses @UpdateDateColumn / @DeleteDateColumn; with that
 * TypeORM filters on `deleted_at IS NULL`, so the bogus values must be cleared
 * or every existing purchase would disappear from queries.
 *
 * Purchases could never actually be soft-deleted before (no code path did it),
 * so every non-null deleted_at is a creation timestamp and is safe to clear.
 */
export class FixPurchaseTimestamps1785000000100 implements MigrationInterface {
  name = 'FixPurchaseTimestamps1785000000100';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('purchased', 'deleted_at'))) return;
    await queryRunner.query(
      `ALTER TABLE "purchased" ALTER COLUMN "deleted_at" DROP NOT NULL,
                              ALTER COLUMN "deleted_at" DROP DEFAULT`,
    );
    await queryRunner.query(
      `UPDATE "purchased" SET "deleted_at" = NULL WHERE "deleted_at" IS NOT NULL`,
    );
  }

  public async down(): Promise<void> {
    // Not reversible: the old values were meaningless creation timestamps.
  }
}
