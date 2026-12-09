import { DbListEntity } from '@/entites/dbList.entity';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CreateDbListTable1784700000000 } from './migrations/1784700000000-CreateDbListTable';
import { RenameDbListNameToDbName1784800000000 } from './migrations/1784800000000-RenameDbListNameToDbName';

const RootDB = TypeOrmModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (configService: ConfigService) => ({
    type: 'postgres',
    host: configService.get('DB_HOST'),
    port: configService.get('DB_PORT'),
    username: configService.get('DB_USERNAME'),
    password: configService.get('DB_PASS'),
    database: configService.get('DB_NAME'),
    entities: [DbListEntity],
    // The root DB holds the tenant registry: schema changes go through
    // migrations only. synchronize would drop/re-add columns it can't map.
    synchronize: false,
    migrations: [
      CreateDbListTable1784700000000,
      RenameDbListNameToDbName1784800000000,
    ],
    migrationsRun: true,
  }),
});

@Module({
  imports: [RootDB, TypeOrmModule.forFeature([DbListEntity])],
})
export class DatabaseModule {}
