import { CurrentUser } from '@/decorators/currentUser';
import { Role } from '@/decorators/Role.decorators';
import { Designation } from '@/entites/user.entity';
import { AuthGaurd } from '@/guards/AuthGaurd';
import { RoleGaurd } from '@/guards/RoleGaurd';
import type { JWT_Payload } from '@/types/common';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CashReportQueryDto,
  ChartQueryDto,
  DateRangeQueryDto,
  StockReportQueryDto,
  UserSalesQueryDto,
} from './report.dto';
import { ReportService } from './report.service';

@ApiTags('Dashboard & Reports')
@UseGuards(AuthGaurd, RoleGaurd)
@Controller('dashboard')
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  @Role(Designation.ADMIN)
  @Get('/')
  async getDashboard() {
    return this.reportService.getDashboard();
  }

  @Role(Designation.ADMIN)
  @Get('/cash-report')
  async getCashReport(
    @Query() { method, value }: CashReportQueryDto,
    @CurrentUser() user?: JWT_Payload,
  ) {
    return this.reportService.getCashReport(method, value, user?.designation);
  }

  @Role(Designation.ADMIN)
  @Get('/notifications')
  async getUndeliveredOrders() {
    return this.reportService.getUndeliveredOrders();
  }

  @Role(Designation.ADMIN)
  @Get('/chart')
  async getChartData(@Query() { days }: ChartQueryDto) {
    return this.reportService.getChartData(days);
  }

  @Role(Designation.ADMIN)
  @Get('/piechart')
  async getPieChartData(@Query() { start_date, end_date }: DateRangeQueryDto) {
    return this.reportService.getPieChartData(start_date, end_date);
  }

  @Role(Designation.ADMIN)
  @Get('/product-chart')
  async getProductChartData() {
    return this.reportService.getProductChartData();
  }

  @Role(Designation.STORE_MANAGER, Designation.ADMIN)
  @Get('/stock-report')
  async getStockReport(@Query() { date, product_id }: StockReportQueryDto) {
    return this.reportService.getStockReport(date, product_id);
  }

  @Role(Designation.ADMIN, Designation.STORE_MANAGER)
  @Get('/user-sales')
  async getUserSales(@Query() { user_id, date }: UserSalesQueryDto) {
    return this.reportService.getUserSalesActivity(user_id, date);
  }

  @Role(Designation.ADMIN)
  @Get('/transactions')
  async getTransactionHistory() {
    return this.reportService.getTransactionHistory();
  }
}
