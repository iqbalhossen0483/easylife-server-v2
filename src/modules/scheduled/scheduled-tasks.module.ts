import { DbListEntity } from '@/entites/dbList.entity';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReportUpdateService } from '@/services/report-update.service';
import { ScheduledTasksService } from './scheduled-tasks.service';

@Module({
  imports: [ScheduleModule.forRoot(), TypeOrmModule.forFeature([DbListEntity])],
  providers: [ScheduledTasksService, ReportUpdateService],
})
export class ScheduledTasksModule {}
