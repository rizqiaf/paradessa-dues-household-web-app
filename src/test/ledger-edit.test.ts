import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';
import { getMonthLedger } from '../lib/ledger';
import { POST as createPayment } from '../app/api/payments/route';
import { PUT } from '../app/api/ledger/[source]/[id]/route';

// A file, not :memory:, because libsql transactions open a second connection
const dbFile = vi.hoisted(() => {
  const file = `${process.env.TMPDIR || '/tmp'}/ledger-edit-test-${process.pid}-${Date.now()}.db`;
  process.env.TURSO_DATABASE_URL = `file:${file}`;
  return file;
});

let token: string;

const request = (method: string, body: unknown) =>
  new NextRequest('http://localhost/api', {
    method,
    headers: { cookie: `paradessa_session=${token}` },
    body: JSON.stringify(body),
  });

const run = (sql: string, ...args: any[]) => getDb().prepare(sql).run(...args);
const all = (sql: string, ...args: any[]) => getDb().prepare(sql).all<any>(...args);

async function pay(house_code: string, amount: number, date = '2026-03-10', target_month = '2026-03'): Promise<string> {
  const res = await createPayment(request('POST', { house_code, amount, date, target_month, payer_name: 'Budi' }));
  return (await res.json()).paymentId;
}

async function edit(source: string, id: string, changes: Record<string, unknown>) {
  const res = await PUT(request('PUT', changes), { params: { source, id } });
  return { status: res.status, ...(await res.json()) };
}

/** "2026-03": total paid on that month's dues rows */
async function paidByMonth(house: string): Promise<Record<string, number>> {
  const rows = await all('SELECT year_month, sum(paid_amount) as paid FROM dues WHERE house_code = ? GROUP BY year_month', house);
  return Object.fromEntries(rows.map((r) => [r.year_month, r.paid]));
}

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
    DELETE FROM payment_allocations; DELETE FROM house_credits; DELETE FROM payments; DELETE FROM dues;
    DELETE FROM expenses; DELETE FROM advance_settlements; DELETE FROM advances; DELETE FROM month_locks;
    DELETE FROM audit_log; DELETE FROM houses;
    INSERT INTO houses (id, code, block, created_at, updated_at) VALUES ('H-A1','A1','A','x','x'), ('H-A2','A2','A','x','x');
  `);
});

describe('editing a payment', () => {
  it('lowering the amount removes the months it no longer covers', async () => {
    const id = await pay('A1', 240000);
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000, '2026-04': 120000 });

    expect((await edit('payment', id, { amount: 120000 })).status).toBe(200);

    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000 });
    expect((await getMonthLedger(2026, 3)).closing_balance).toBe(120000);
  });

  it('keeps what other payments put on the same month', async () => {
    await pay('A1', 50000);
    const second = await pay('A1', 70000);

    await edit('payment', second, { amount: 20000 });

    expect(await paidByMonth('A1')).toEqual({ '2026-03': 70000 });
    const statuses = await all("SELECT component_name, status FROM dues WHERE house_code = 'A1' ORDER BY component_name");
    expect(statuses.map((d) => `${d.component_name}:${d.status}`)).toEqual(['Air:lunas', 'Pokok:lunas']);
  });

  it('moving to another house skips the months that house already paid', async () => {
    await pay('A2', 120000);
    const id = await pay('A1', 120000);

    const res = await edit('payment', id, { house_code: 'A2' });

    expect(res.allocationSummary).toBe("Iuran Apr'26");
    expect(await paidByMonth('A1')).toEqual({});
    expect(await paidByMonth('A2')).toEqual({ '2026-03': 120000, '2026-04': 120000 });
  });

  it('counts months already paid by imported "Total" allocations', async () => {
    await run(`INSERT INTO payments (id, payment_number, date, house_id, house_code, payer_name, amount, created_at, updated_at)
               VALUES ('IMP-1', 'IMP-1', '2026-03-01', 'H-A2', 'A2', 'Impor', 120000, 'x', 'x')`);
    await run(`INSERT INTO payment_allocations (id, payment_id, house_id, house_code, year_month, component_name, amount, created_at)
               VALUES ('AL-IMP', 'IMP-1', 'H-A2', 'A2', '2026-03', 'Total', 120000, 'x')`);
    const id = await pay('A1', 120000);

    await edit('payment', id, { house_code: 'A2' });

    expect(await paidByMonth('A2')).toEqual({ '2026-04': 120000 });
  });

  it('turns an unallocatable remainder into credit and drops it again', async () => {
    const id = await pay('A1', 120000);
    await edit('payment', id, { amount: 120000 * 37 });
    expect((await all('SELECT amount FROM house_credits'))[0].amount).toBe(120000);

    await edit('payment', id, { amount: 120000 });
    expect(await all('SELECT * FROM house_credits')).toEqual([]);
  });

  it('a date change moves the cash but not the dues months', async () => {
    const id = await pay('A1', 120000);

    await edit('payment', id, { date: '2026-04-02', note: 'salah tanggal' });

    expect((await getMonthLedger(2026, 3)).total_masuk).toBe(0);
    expect((await getMonthLedger(2026, 4)).total_masuk).toBe(120000);
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000 });
    expect((await all('SELECT * FROM audit_log WHERE action = ?', 'UPDATE')).length).toBe(1);
  });
});

describe('marking the months a payment covers', () => {
  it('moves the money to exactly the marked months, skipping the gap', async () => {
    const id = await pay('A1', 240000);

    const res = await edit('payment', id, { months: ['2026-07', '2026-05'] });

    expect(res.allocationSummary).toBe("Iuran 2 bulan: Mei'26, Jul'26");
    expect(await paidByMonth('A1')).toEqual({ '2026-05': 120000, '2026-07': 120000 });
  });

  it('keeps the allocation when the marks are sent back unchanged', async () => {
    const id = await pay('A1', 240000);

    const res = await edit('payment', id, { months: ['2026-03', '2026-04'], note: 'x' });

    expect(res.allocationSummary).toBeUndefined();
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000, '2026-04': 120000 });
  });

  it('keeps money beyond the marked months as credit', async () => {
    const id = await pay('A1', 240000);

    await edit('payment', id, { months: ['2026-06'] });

    expect(await paidByMonth('A1')).toEqual({ '2026-06': 120000 });
    expect((await all('SELECT amount FROM house_credits'))[0].amount).toBe(120000);
  });

  it('refuses months it cannot pay and changes nothing', async () => {
    await pay('A1', 120000); // March
    const id = await pay('A1', 120000, '2026-03-11', '2026-04');

    for (const months of [['2026-03'], ['2026-04', '2026-05'], [], ['2026-13'], ['2026-04', '2029-01'], 'April']) {
      expect((await edit('payment', id, { months })).status, JSON.stringify(months)).toBe(400);
    }
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000, '2026-04': 120000 });
  });
});

describe('choosing what counts as a full month', () => {
  const status = async () => (await all("SELECT year_month, sum(amount) as due, sum(paid_amount) as paid FROM dues WHERE house_code = 'A1' GROUP BY year_month ORDER BY year_month"))
    .map((r) => `${r.year_month.slice(5)}:${r.paid}/${r.due}`);
  const months = ['2026-03', '2026-04', '2026-05', '2026-06'];

  it('makes each marked month fully paid at that fee, and can be changed back', async () => {
    const id = await pay('A1', 200000);
    expect((await edit('payment', id, { months, monthly_fee: 50000 })).status).toBe(200);
    expect(await status()).toEqual(['03:50000/50000', '04:50000/50000', '05:50000/50000', '06:50000/50000']);

    expect((await edit('payment', id, { months: ['2026-03'], monthly_fee: 120000 })).status).toBe(200);
    expect(await status()).toEqual(['03:120000/120000']);
  });

  it('lowers an unpaid bill and works in a locked month without moving cash', async () => {
    const id = await pay('A1', 70000);
    await run(`INSERT INTO dues (id, house_id, house_code, year_month, component_id, component_name, amount, paid_amount, status, created_at, updated_at)
      VALUES ('D', 'H-A1', 'A1', '2026-01', 'GEN', 'Sampah', 50000, 0, 'belum bayar', 'x', 'x')`);
    await run(`INSERT INTO month_locks (id, year_month, status, created_at) VALUES ('L', '2026-03', 'terkunci', 'x')`);

    expect((await edit('payment', id, { months: ['2026-01'], monthly_fee: 70000 })).status).toBe(200);
    expect(await status()).toEqual(['01:70000/70000']);
    expect((await getMonthLedger(2026, 3)).closing_balance).toBe(70000);
  });

  it('refuses any other amount', async () => {
    const id = await pay('A1', 120000);
    expect((await edit('payment', id, { monthly_fee: 1 })).status).toBe(400);
    expect(await status()).toEqual(['03:120000/120000']);
  });
});

describe('a month recorded as paid with no payment behind it', () => {
  const sheetPaid = () => run(`INSERT INTO dues (id, house_id, house_code, year_month, component_id, component_name, amount, paid_amount, status, created_at, updated_at)
    VALUES ('S', 'H-A1', 'A1', '2025-12', 'GEN', 'Pokok', 50000, 50000, 'lunas', 'x', 'x')`);

  it('takes a payment marked on it without counting twice', async () => {
    const id = await pay('A1', 120000);
    await sheetPaid();
    expect((await edit('payment', id, { months: ['2025-12'] })).status).toBe(200);
    expect(await paidByMonth('A1')).toEqual({ '2025-12': 120000 });
  });

  it('keeps the amount it was billed after the house fee drops', async () => {
    const id = await pay('A1', 150000);
    await sheetPaid();
    await run(`INSERT INTO dues (id, house_id, house_code, year_month, component_id, component_name, amount, paid_amount, status, created_at, updated_at)
      VALUES ('S2', 'H-A1', 'A1', '2025-12', 'GEN', 'Sampah', 50000, 50000, 'lunas', 'x', 'x')`);
    await run(`INSERT OR IGNORE INTO fee_components (id, name, amount, effective_from) VALUES ('FC-POKOK','Pokok',50000,'2025-01-01')`);
    await run(`INSERT INTO house_subscriptions (id, house_id, house_code, component_id, component_name, effective_from) VALUES ('SUB', 'H-A1', 'A1', 'FC-POKOK', 'Pokok', '2026-01-01')`);
    expect((await edit('payment', id, { months: ['2025-12'] })).status).toBe(200);
    await run('DELETE FROM house_subscriptions');
    expect(await paidByMonth('A1')).toEqual({ '2025-12': 100000 });
    expect(await all('SELECT sum(amount) as credit FROM house_credits')).toEqual([{ credit: 50000 }]);
  });

  it('is left alone when another payment covers it', async () => {
    const first = await pay('A1', 120000, '2026-03-10', '2025-12');
    const second = await pay('A1', 120000);
    expect((await edit('payment', second, { months: ['2025-12'] })).status).toBe(400);
    expect(await paidByMonth('A1')).toEqual({ '2025-12': 120000, '2026-03': 120000 });
    expect(first).toBeTruthy();
  });
});

describe('editing other entries', () => {
  it('updates an expense and the running balance', async () => {
    await run(`INSERT INTO expenses (id, expense_number, date, category, description, amount, created_at, updated_at)
               VALUES ('E1', 'E1', '2026-03-05', 'Lain-lain', 'Lampu', 30000, 'x', 'x')`);

    expect((await edit('expense', 'E1', { amount: 45000 })).status).toBe(200);
    expect((await getMonthLedger(2026, 3)).closing_balance).toBe(-45000);
  });

  it('keeps the advance balance in step with its cash settlement', async () => {
    await run(`INSERT INTO advances (id, advance_number, date, resident_name, description, total_amount, settled_amount, balance, status, created_at, updated_at)
               VALUES ('A', 'A', '2026-03-01', 'Robi', 'Liwet', 100000, 40000, 60000, 'active', 'x', 'x')`);
    await run(`INSERT INTO advance_settlements (id, advance_id, date, amount, settlement_type, created_at)
               VALUES ('S', 'A', '2026-03-02', 40000, 'cash', 'x')`);

    expect((await edit('advance_settlement', 'S', { amount: 100001 })).status).toBe(400);
    expect((await edit('advance_settlement', 'S', { amount: 100000 })).status).toBe(200);
    expect((await all('SELECT balance, status FROM advances'))[0]).toMatchObject({ balance: 0, status: 'settled' });
  });
});

describe('rejected edits change nothing', () => {
  it('refuses a locked month, whether the entry is in it or moving into it', async () => {
    const id = await pay('A1', 120000);
    await run(`INSERT INTO month_locks (id, year_month, status, created_at) VALUES ('L', '2026-02', 'terkunci', 'x')`);

    expect((await edit('payment', id, { date: '2026-02-20' })).status).toBe(403);

    await run(`UPDATE month_locks SET year_month = '2026-03'`);
    expect((await edit('payment', id, { date: '2026-04-20' })).status).toBe(403);
    expect((await all('SELECT date FROM payments'))[0].date).toBe('2026-03-10');
  });

  it('allows only re-marking months or moving house for a payment in a locked month', async () => {
    const id = await pay('A1', 120000);
    await run(`INSERT INTO month_locks (id, year_month, status, created_at) VALUES ('L', '2026-03', 'terkunci', 'x')`);

    expect((await edit('payment', id, { months: ['2026-02'], amount: 100000 })).status).toBe(403);
    expect((await edit('payment', id, { months: ['2026-02'], note: 'x' })).status).toBe(403);
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000 });

    expect((await edit('payment', id, { months: ['2026-02'] })).status).toBe(200);
    expect(await paidByMonth('A1')).toEqual({ '2026-02': 120000 });

    expect((await edit('payment', id, { house_code: 'A2' })).status).toBe(200);
    expect(await paidByMonth('A1')).toEqual({});
    expect(await paidByMonth('A2')).toEqual({ '2026-02': 120000 });
    expect((await getMonthLedger(2026, 3)).closing_balance).toBe(120000);
  });

  it('refuses invalid input', async () => {
    const id = await pay('A1', 120000);
    for (const bad of [{ amount: 0 }, { amount: '5000' }, { amount: 10.5 }, { date: '2026-02-30' }, { house_code: 'Z9' }, { payer_name: ' ' }, { method: 'barter' }]) {
      expect((await edit('payment', id, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await edit('payment', 'nope', {})).status).toBe(404);
    expect((await edit('users', 'USR-ADMIN-1', {})).status).toBe(404);
    expect(await paidByMonth('A1')).toEqual({ '2026-03': 120000 });
  });
});
