import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';
import { POST as addHouse } from '../app/api/houses/route';
import { PUT } from '../app/api/houses/[code]/route';

// A file, not :memory:, because libsql transactions open a second connection
const dbFile = vi.hoisted(() => {
  const file = `${process.env.TMPDIR || '/tmp'}/houses-test-${process.pid}-${Date.now()}.db`;
  process.env.TURSO_DATABASE_URL = `file:${file}`;
  return file;
});

let admin: string;
let warga: string;

const request = (method: string, body: unknown, token = admin) =>
  new NextRequest('http://localhost/api', { method, headers: { cookie: `paradessa_session=${token}` }, body: JSON.stringify(body) });
const edit = async (body: unknown, token?: string) => (await PUT(request('PUT', body, token), { params: { code: 'A1' } })).status;
const house = () => getDb().prepare("SELECT status, handover_date, notes FROM houses WHERE code = 'A1'").get<any>();
const residents = () => getDb().prepare("SELECT name, phone FROM residents WHERE house_code = 'A1'").all<any>();

beforeAll(async () => {
  await initSchema(getDb());
  await seedDefaultUsers(getDb());
  admin = (await createSession('USR-ADMIN-1')).token;
  warga = (await createSession('USR-WARGA-A1')).token;
  await getDb().exec(`
    INSERT OR IGNORE INTO fee_components (id, name, amount, effective_from) VALUES ('FC-POKOK','Pokok',50000,'2025-01-01');
    INSERT INTO houses (id, code, block, status, handover_date, notes, created_at, updated_at) VALUES ('H-A1','A1','A','dihuni','2025-05-02','keep','x','x');
    INSERT INTO residents (id, house_id, house_code, name, phone, start_date, is_active, created_at) VALUES ('R1','H-A1','A1','Eko','0812','2025-05-02',1,'x');
  `);
});

afterAll(() => {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });
});

describe('editing a household', () => {
  it('renames the resident in place and keeps what was not sent', async () => {
    expect(await edit({ resident_name: ' Eko Agung ' })).toBe(200);
    expect(await residents()).toEqual([{ name: 'Eko Agung', phone: '0812' }]);
    expect(await house()).toEqual({ status: 'dihuni', handover_date: '2025-05-02', notes: 'keep' });
  });

  it('sets the monthly fee, and the full fee removes the override', async () => {
    const fee = async () => (await getDb().prepare("SELECT component_name FROM house_subscriptions WHERE house_code = 'A1'").all<any>()).map((r) => r.component_name);
    expect(await edit({ monthly_fee: 50000 })).toBe(200);
    expect(await fee()).toEqual(['Pokok']);
    expect(await edit({ monthly_fee: 999 })).toBe(400);
    expect(await edit({ monthly_fee: 120000 })).toBe(200);
    expect(await fee()).toEqual([]);
  });

  it('refuses a blank name, a bad date and residents', async () => {
    expect(await edit({ resident_name: '  ' })).toBe(400);
    expect(await edit({ handover_date: '2/5/2025' })).toBe(400);
    expect(await edit({ resident_name: 'X' }, warga)).toBe(403);
    expect((await residents())[0].name).toBe('Eko Agung');
  });

  it('does not let "add house" overwrite an existing one', async () => {
    expect((await addHouse(request('POST', { code: 'A1', resident_name: 'Other' }))).status).toBe(409);
    expect((await house()).handover_date).toBe('2025-05-02');
    expect(await residents()).toHaveLength(1);
  });
});
