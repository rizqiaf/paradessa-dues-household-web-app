import { describe, it, expect, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';
import { GET as dashboard } from '../app/api/dashboard/route';
import { POST as report } from '../app/api/reports/monthly/route';
import { POST as advances } from '../app/api/advances/route';

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = ':memory:';
});

let token: string;

const request = (method: string, body?: unknown, path = '/api') =>
  new NextRequest(`http://localhost${path}`, {
    method,
    headers: { cookie: `paradessa_session=${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });

const load = async () => (await dashboard(request('GET', undefined, '/api/dashboard?year=2026&month=12'))).json();
const setPublished = (month: number, action: 'publish' | 'unlock') => report(request('POST', { year: 2026, month, action }));

beforeAll(async () => {
  await initSchema(getDb());
  await seedDefaultUsers(getDb());
  token = (await createSession('USR-ADMIN-1')).token;
  for (const [id, date, amount] of [['A', '2026-10-05', 100], ['B', '2026-11-05', 20], ['C', '2026-12-05', 3]] as const) {
    await getDb().prepare(`INSERT INTO other_income (id, income_number, date, category, description, amount, created_at, updated_at)
      VALUES (?, ?, ?, 'x', 'x', ?, 'x', 'x')`).run(id, id, date, amount);
  }
});

describe('publishing a month', () => {
  it('counts nothing while no month is published', async () => {
    expect(await load()).toMatchObject({ currentBalance: 0, publishedThrough: null });
  });

  it('dashboard balance stops at the latest published month', async () => {
    await setPublished(11, 'publish');
    const data = await load();
    // October is a draft but sits before November, so it is part of the balance
    expect(data).toMatchObject({ currentBalance: 120, publishedThrough: '2026-11' });
    expect(data.thisMonth).toMatchObject({ published: false, pemasukan: 3 });

    await setPublished(12, 'publish');
    expect((await load()).currentBalance).toBe(123);
  });

  it('unpublishing takes the month out again', async () => {
    await setPublished(12, 'unlock');
    expect(await load()).toMatchObject({ currentBalance: 120, publishedThrough: '2026-11' });
  });

  it('rejects a malformed month', async () => {
    for (const month of [0, 13, '12']) {
      expect((await report(request('POST', { year: 2026, month, action: 'publish' }))).status).toBe(400);
    }
    expect((await load()).publishedThrough).toBe('2026-11');
  });

  it('blocks a cash advance repayment dated in a published month', async () => {
    await getDb().prepare(`INSERT INTO advances (id, advance_number, date, resident_name, description, total_amount, balance, created_at, updated_at)
      VALUES ('ADV', 'ADV', '2026-10-01', 'x', 'x', 50, 50, 'x', 'x')`).run();
    const settle = (date: string) =>
      advances(request('POST', { action: 'settle', advance_id: 'ADV', amount: 10, settlement_type: 'cash', date }));

    expect((await settle('2026-11-20')).status).toBe(403);
    expect((await settle('2026-12-20')).status).toBe(200);
  });
});
