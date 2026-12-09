import { ReportUpdateService } from '@/services/report-update.service';
import { Module } from '@nestjs/common';
import { TransactionController } from './transaction.controller';
import { TransactionService } from './transaction.service';

@Module({
  controllers: [TransactionController],
  providers: [TransactionService, ReportUpdateService],
})
export class TransactionModule {}
