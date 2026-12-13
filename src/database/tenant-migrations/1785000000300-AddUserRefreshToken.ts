import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Stores the SHA-256 hash of each user's current refresh token, used by
 * POST /auth/refresh for rotation and reuse detection.
 */
export class AddUserRefreshToken1785000000300 implements MigrationInterface {
  name = 'AddUserRefreshToken1785000000300';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Fresh tenant: the table is created by synchronize, with the column.
    if (!(await queryRunner.hasTable('users'))) return;
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "refresh_token" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "refresh_token"`,
    );
  }
}
