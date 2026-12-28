import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';
import { getMonthLedger } from '../lib/ledger';
import { POST as createPayment } from '../app/api/payments/route';
import { POST as preview } from '../app/api/payments/preview/route';

// A file, not :memory:, because libsql transactions open a second connection
const dbFile = vi.hoisted(() => {
  const file = `${process.env.TMPDIR || '/tmp'}/multi-month-test-${process.pid}-${Date.now()}.db`;
  process.env.TURSO_DATABASE_URL = `file:${file}`;
  return file;
});

let token: string;

const request = (body: unknown) =>
  new NextRequest('http://localhost/api', {
    method: 'POST',
    headers: { cookie: `paradessa_session=${token}` },
    body: JSON.stringify(body),
  });

async function pay(amount: number, extra: Record<string, unknown> = {}) {
  const res = await createPayment(request({ house_code: 'A1', amount, date: '2026-12-03', target_month: 'auto', ...extra }));
  return { status: res.status, ...(await res.json()) };
}

const all = (sql: string) => getDb().prepare(sql).all<any>();

/** "2026-12": "170000/120000 paid/owed" per month */
async function dues(): Promise<Record<string, string>> {
  const rows = await all("SELECT year_month, sum(paid_amount) as paid, sum(amount) as owed FROM dues WHERE house_code = 'A1' GROUP BY year_month");
  return Object.fromEntries(rows.map((r) => [r.year_month, `${r.paid}/${r.owed}`]));
}

const FULL = '120000/120000';

beforeAll(async () => {
  await initSchema(getDb());
  await seedDefaultUsers(getDb());
  token = (await createSession('USR-ADMIN-1')).token;
});

afterAll(() => {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });
});

beforeEach(async () => {
  await getDb().exec(`
    DROP TRIGGER IF EXISTS fail_allocation;
    DELETE FROM payment_allocations; DELETE FROM house_credits; DELETE FROM payments; DELETE FROM dues;
    DELETE FROM audit_log; DELETE FROM houses;
    INSERT INTO houses (id, code, block, created_at, updated_at) VALUES ('H-A1','A1','A','x','x');
  `);
});

describe('paying several months at once', () => {
  it('covers December to February across the year, with the cash in December', async () => {
    const res = await pay(360000, { target_month: '2026-12' });

    expect(res.coverageSummary).toBe("Iuran 3 bulan: Des'26, Jan'27, Feb'27");
    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': FULL, '2027-02': FULL });
    expect((await getMonthLedger(2026, 12)).total_masuk).toBe(360000);
    expect((await getMonthLedger(2027, 1)).total_masuk).toBe(0);
  });

  it('skips a month that is already paid instead of paying it twice', async () => {
    await pay(120000, { target_month: '2027-01' });
    await pay(240000, { target_month: '2026-12' });

    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': FULL, '2027-02': FULL });
  });

  it('finishes a part-paid component, Sampah included, before the next month', async () => {
    await pay(60000, { target_month: '2026-12' }); // Pokok, plus half of Air
    await pay(180000);

    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': FULL });
  });

  it('completes the chosen month when only whole components are missing', async () => {
    await pay(50000, { target_month: '2026-12' });
    await pay(120000, { target_month: '2026-12' });

    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': '50000/50000' });
  });

  // Some houses pay less than the full fee on purpose (no Sampah); auto must not pull them back
  it('keeps moving forward for a house that pays without Sampah', async () => {
    await pay(70000);
    await pay(70000);

    expect(await dues()).toEqual({ '2026-12': '70000/70000', '2027-01': '70000/70000' });
  });

  it('previews what N months cost, and paying that covers exactly N months', async () => {
    await pay(60000, { target_month: '2026-12' });

    const res = await preview(request({ house_code: 'A1', amount: 0, date: '2026-12-10', target_month: 'auto' }));
    const { monthAmounts } = await res.json();
    expect(monthAmounts).toHaveLength(12);
    expect(monthAmounts.slice(0, 2)).toEqual([
      { year_month: '2026-12', remaining: 60000 },
      { year_month: '2027-01', remaining: 120000 },
    ]);

    await pay(180000);
    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': FULL });
  });

  it('ignores an allocation sent by the client', async () => {
    await pay(240000, {
      target_month: '2026-12',
      custom_allocations: [{ year_month: '2030-01', component_name: 'Pokok', amount: 999999 }],
    });

    expect(await dues()).toEqual({ '2026-12': FULL, '2027-01': FULL });
  });

  it('saves nothing when any part fails', async () => {
    await getDb().exec(`CREATE TRIGGER fail_allocation BEFORE INSERT ON payment_allocations
      WHEN NEW.year_month = '2027-01' BEGIN SELECT RAISE(ABORT, 'boom'); END;`);

    expect((await pay(240000, { target_month: '2026-12' })).status).toBe(500);

    for (const table of ['payments', 'payment_allocations', 'dues', 'audit_log']) {
      expect(await all(`SELECT * FROM ${table}`), table).toEqual([]);
    }
  });

  it('refuses a bad amount or month', async () => {
    for (const bad of [{ amount: '240000' }, { amount: 1.5 }, { target_month: '2026-13' }]) {
      expect((await pay(120000, bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });
});
