import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { Designation } from '@/entites/user.entity';
import { businessDay, shiftDateStr } from '@/utils/business-date';
import { BadRequestException } from '@nestjs/common';
import { ReportService } from './report.service';

describe('ReportService.getCashReport', () => {
  const repo = {
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((d: unknown) => d),
  };
  const service = new ReportService({
    getRepository: () => Promise.resolve(repo),
  } as unknown as TenantDatabaseService);
  const today = businessDay().dateStr;
  const old = shiftDateStr(today, -90);

  beforeEach(() => jest.clearAllMocks());

  it('lets super_admin read any daily report', async () => {
    const res = await service.getCashReport(
      'date',
      old,
      Designation.SUPER_ADMIN,
    );
    expect(res.success).toBe(true);
    expect(repo.findOne).toHaveBeenCalledWith({ where: { date: old } });
  });

  it('limits admin to the last 2 months', async () => {
    await expect(
      service.getCashReport('date', old, Designation.ADMIN),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.getCashReport(
        'date',
        shiftDateStr(today, -30),
        Designation.ADMIN,
      ),
    ).resolves.toMatchObject({ success: true });
  });

  it("defaults to today's Bangladesh date", async () => {
    await service.getCashReport('date', undefined, Designation.ADMIN);
    expect(repo.findOne).toHaveBeenCalledWith({ where: { date: today } });
  });

  it('rejects a value in the wrong format for the method', async () => {
    await expect(
      service.getCashReport('month', '2026-13', Designation.SUPER_ADMIN),
    ).rejects.toThrow('YYYY-MM');
    await expect(
      service.getCashReport('year', '2026-12', Designation.SUPER_ADMIN),
    ).rejects.toThrow('YYYY');
    await expect(
      service.getCashReport('date', '2026-02-30', Designation.SUPER_ADMIN),
    ).rejects.toThrow('YYYY-MM-DD');
  });
});
