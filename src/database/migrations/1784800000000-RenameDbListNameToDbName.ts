import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = 'db_list';

/**
 * DbListEntity's column was renamed from `name` to `db_name` (edd2bf7), but
 * databases created by the earlier migration still have `name`. Rename it in
 * place so the tenant database names are kept.
 *
 * If both columns exist (synchronize added an empty `db_name` next to `name`),
 * copy the values across and drop `name`.
 */
export class RenameDbListNameToDbName1784800000000 implements MigrationInterface {
  name = 'RenameDbListNameToDbName1784800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable(TABLE))) return;
    const hasName = await queryRunner.hasColumn(TABLE, 'name');
    const hasDbName = await queryRunner.hasColumn(TABLE, 'db_name');
    if (!hasName) return;

    if (!hasDbName) {
      await queryRunner.renameColumn(TABLE, 'name', 'db_name');
      return;
    }

    await queryRunner.query(
      `UPDATE "${TABLE}" SET "db_name" = "name" WHERE "db_name" IS NULL`,
    );
    await queryRunner.dropColumn(TABLE, 'name');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable(TABLE))) return;
    if (
      (await queryRunner.hasColumn(TABLE, 'db_name')) &&
      !(await queryRunner.hasColumn(TABLE, 'name'))
    ) {
      await queryRunner.renameColumn(TABLE, 'db_name', 'name');
    }
  }
}
