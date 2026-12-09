import { EntityManager } from 'typeorm';
import { ReportUpdateService } from './report-update.service';

/** Minimal fake repository recording query-builder calls per table. */
function fakeRepo(table: string, existing: Record<string, unknown> | null) {
  const calls: { op: string; arg: unknown; params?: unknown }[] = [];
  let row = existing;
  type QB = Record<string, jest.Mock>;
  const qb: QB = {};
  const chain = () => qb;
  qb.update = jest.fn(chain);
  qb.insert = jest.fn(chain);
  qb.orIgnore = jest.fn(chain);
  qb.where = jest.fn(chain);
  qb.execute = jest.fn();
  qb.set = jest.fn((v: unknown): QB => {
    calls.push({ op: 'set', arg: v });
    return qb;
  });
  qb.values = jest.fn((v: Record<string, unknown>): QB => {
    calls.push({ op: 'insert', arg: v });
    row = { id: 99, ...v };
    return qb;
  });
  qb.setParameters = jest.fn((p: unknown): QB => {
    calls[calls.length - 1].params = p;
    return qb;
  });
  return {
    calls,
    repo: {
      metadata: { tableName: table },
      findOne: jest.fn(() => Promise.resolve(row)),
      find: jest.fn(() => Promise.resolve([{ id: 1, closing: '700.00' }])),
      createQueryBuilder: jest.fn((): QB => qb),
    },
  };
}

describe('ReportUpdateService', () => {
  const service = new ReportUpdateService();

  it('applies the movement and closing in one atomic update per period', async () => {
    const repos = [
      fakeRepo('daily', { id: 1 }),
      fakeRepo('monthly', { id: 2 }),
      fakeRepo('yearly', { id: 3 }),
    ];
    let i = 0;
    const mgr = {
      getRepository: () => repos[i++].repo,
    } as unknown as EntityManager;

    await service.updateCashReport('expense', 250, mgr);

    for (const { calls } of repos) {
      expect(calls).toHaveLength(1);
      const set = calls[0].arg as Record<string, () => string>;
      expect(set.expense()).toBe('"expense" + :amount');
      expect(set.closing()).toBe('"closing" + :delta');
      expect(calls[0].params).toEqual({ amount: 250, delta: -250 });
    }
  });

  it('does not change closing for purchase', async () => {
    const r = fakeRepo('daily', { id: 1 });
    const mgr = { getRepository: () => r.repo } as unknown as EntityManager;
    await service.updateCashReport('purchase', 100, mgr);
    expect(r.calls[0].params).toEqual({ amount: 100, delta: 0 });
  });

  it('creates a missing period row with opening = last closing, insert-or-ignore', async () => {
    const r = fakeRepo('daily', null);
    const mgr = { getRepository: () => r.repo } as unknown as EntityManager;

    await service.ensureDailyCashReport(mgr);

    expect(r.calls[0].op).toBe('insert');
    expect(r.calls[0].arg).toMatchObject({ opening: 700, closing: 700 });
    expect(r.repo.createQueryBuilder().orIgnore).toHaveBeenCalled();
  });

  it('skips zero amounts', async () => {
    const getRepository = jest.fn();
    await service.updateCashReport('collection', 0, {
      getRepository,
    } as unknown as EntityManager);
    expect(getRepository).not.toHaveBeenCalled();
  });

  it('adds stock movements atomically', async () => {
    const r = fakeRepo('daily_stock', { id: 5, remaining_stock: '10.00' });
    const mgr = { getRepository: () => r.repo } as unknown as EntityManager;

    await service.updateStockReport(1, 3, 0, 7, mgr);

    const set = r.calls[0].arg as Record<string, unknown>;
    expect((set.total_sold as () => string)()).toBe('"total_sold" + :sold');
    expect(set.remaining_stock).toBe(7);
    expect(r.calls[0].params).toEqual({ sold: 3, purchased: 0 });
  });
});
