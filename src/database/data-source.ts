import 'dotenv/config';
import { DataSource } from 'typeorm';
import { DbListEntity } from '../entites/dbList.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  entities: [DbListEntity],
  migrations: [__dirname + '/migrations/*.{ts,js}'],
  synchronize: false,
});
