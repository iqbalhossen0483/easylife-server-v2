import { MigrationInterface, QueryRunner, Table, TableColumn } from 'typeorm';

const TABLE = 'db_list';

export class CreateDbListTable1784700000000 implements MigrationInterface {
  name = 'CreateDbListTable1784700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasTable = await queryRunner.hasTable(TABLE);

    if (!hasTable) {
      await queryRunner.createTable(
        new Table({
          name: TABLE,
          columns: [
            {
              name: 'id',
              type: 'int',
              isPrimary: true,
              isGenerated: true,
              generationStrategy: 'increment',
            },
            {
              // Must match DbListEntity.db_name (renamed from "name" in edd2bf7).
              name: 'db_name',
              type: 'varchar',
              length: '40',
              isNullable: false,
              isUnique: true,
            },
            {
              name: 'title',
              type: 'varchar',
              length: '50',
              isNullable: false,
            },
            {
              name: 'short_title',
              type: 'varchar',
              length: '15',
              isNullable: false,
            },
            {
              name: 'max_user',
              type: 'int',
              isNullable: false,
            },
            {
              name: 'production',
              type: 'bool',
              isNullable: false,
            },
            {
              name: 'primary_user',
              type: 'int',
              isNullable: false,
            },
            {
              name: 'max_product',
              type: 'int',
              isNullable: false,
            },
            {
              name: 'max_customer',
              type: 'int',
              isNullable: false,
            },
            {
              name: 'current_user',
              type: 'int',
              isNullable: false,
              default: 0,
            },
            {
              name: 'current_product',
              type: 'int',
              isNullable: false,
              default: 0,
            },
            {
              name: 'current_customer',
              type: 'int',
              isNullable: false,
              default: 0,
            },
            {
              name: 'phone',
              type: 'varchar',
              length: '11',
              isNullable: true,
            },
            {
              name: 'address',
              type: 'varchar',
              length: '100',
              isNullable: true,
            },
            {
              name: 'alt_phone',
              type: 'varchar',
              length: '11',
              isNullable: true,
            },
            {
              name: 'owner_name',
              type: 'varchar',
              length: '40',
              isNullable: true,
            },
          ],
        }),
        true,
      );
      return;
    }

    // Table already exists (e.g. created earlier by synchronize: true) —
    // add whatever columns are missing instead of failing.
    const nullableColumns: TableColumn[] = [
      new TableColumn({ name: 'title', type: 'varchar', length: '50' }),
      new TableColumn({
        name: 'short_title',
        type: 'varchar',
        length: '15',
      }),
      new TableColumn({ name: 'max_user', type: 'int' }),
      new TableColumn({ name: 'production', type: 'bool' }),
      new TableColumn({ name: 'primary_user', type: 'int' }),
      new TableColumn({ name: 'max_product', type: 'int' }),
      new TableColumn({ name: 'max_customer', type: 'int' }),
      new TableColumn({
        name: 'current_user',
        type: 'int',
        default: 0,
      }),
      new TableColumn({
        name: 'current_product',
        type: 'int',
        default: 0,
      }),
      new TableColumn({
        name: 'current_customer',
        type: 'int',
        default: 0,
      }),
      new TableColumn({
        name: 'phone',
        type: 'varchar',
        length: '11',
        isNullable: true,
      }),
      new TableColumn({
        name: 'address',
        type: 'varchar',
        length: '100',
        isNullable: true,
      }),
      new TableColumn({
        name: 'alt_phone',
        type: 'varchar',
        length: '11',
        isNullable: true,
      }),
      new TableColumn({
        name: 'owner_name',
        type: 'varchar',
        length: '40',
        isNullable: true,
      }),
    ];

    for (const column of nullableColumns) {
      const exists = await queryRunner.hasColumn(TABLE, column.name);
      if (!exists) {
        // Add as nullable first so existing rows don't violate NOT NULL,
        // then tighten it once every row has a real value.
        await queryRunner.addColumn(
          TABLE,
          new TableColumn({ ...column, isNullable: true }),
        );
        if (!column.isNullable) {
          await queryRunner.query(
            `UPDATE "${TABLE}" SET "${column.name}" = ${defaultBackfillExpr(column)} WHERE "${column.name}" IS NULL`,
          );
          await queryRunner.changeColumn(TABLE, column.name, column);
        }
      }
    }

    // A table from an older schema may still call this column "name";
    // RenameDbListNameToDbName1784800000000 renames it. Only add it when
    // neither exists.
    const hasDbName =
      (await queryRunner.hasColumn(TABLE, 'db_name')) ||
      (await queryRunner.hasColumn(TABLE, 'name'));
    if (!hasDbName) {
      await queryRunner.addColumn(
        TABLE,
        new TableColumn({
          name: 'db_name',
          type: 'varchar',
          length: '40',
          isNullable: true,
        }),
      );
      // Backfill with a unique placeholder per row so the NOT NULL + UNIQUE
      // constraints below can be applied safely. Replace with real values
      // before relying on this column.
      await queryRunner.query(
        `UPDATE "${TABLE}" SET "db_name" = 'tenant-' || id WHERE "db_name" IS NULL`,
      );
      await queryRunner.changeColumn(
        TABLE,
        'db_name',
        new TableColumn({
          name: 'db_name',
          type: 'varchar',
          length: '40',
          isNullable: false,
          isUnique: true,
        }),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable(TABLE, true);
  }
}

function defaultBackfillExpr(column: TableColumn): string {
  if (column.type === 'int') return '0';
  if (column.type === 'bool') return 'false';
  return `''`;
}
