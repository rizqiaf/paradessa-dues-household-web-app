import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';
import { ONLINE_WINDOW_MS } from '../lib/presence-config';
import { POST as ping } from '../app/api/presence/route';
import { GET as listUsers } from '../app/api/users/route';
import { POST as logout } from '../app/api/auth/logout/route';

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = ':memory:';
});

let admin: string;
let warga: string;

const req = (method: string, token: string) =>
  new NextRequest('http://localhost/api', { method, headers: { cookie: `paradessa_session=${token}` } });
const resident = async () =>
  (await (await listUsers(req('GET', admin))).json()).data.find((u: any) => u.id === 'USR-WARGA-A1');

beforeAll(async () => {
  await initSchema(getDb());
  await seedDefaultUsers(getDb());
  admin = (await createSession('USR-ADMIN-1')).token;
  warga = (await createSession('USR-WARGA-A1')).token;
});

afterEach(() => vi.useRealTimers());

describe('online status', () => {
  it('is offline with no last-seen before the first ping', async () => {
    expect(await resident()).toMatchObject({ online: false, last_seen_at: null });
  });

  it('is online after a ping, and offline once pings stop', async () => {
    expect((await ping(req('POST', warga))).status).toBe(200);
    expect((await resident()).online).toBe(true);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ONLINE_WINDOW_MS + 1000);
    const later = await resident();
    expect(later.online).toBe(false);
    expect(later.last_seen_at).toBeTruthy();
  });

  it('tells only the Bendahara who is online', async () => {
    await ping(req('POST', warga));
    const forAdmin = await (await ping(req('POST', admin))).json();
    expect(forAdmin.online.map((u: any) => u.id)).toEqual(['USR-ADMIN-1', 'USR-WARGA-A1']);
    expect(Object.keys(forAdmin.online[0]).sort()).toEqual(['house_code', 'id', 'name', 'role']);
    expect((await (await ping(req('POST', warga))).json()).online).toBeUndefined();
  });

  it('goes offline immediately on logout', async () => {
    await ping(req('POST', warga));
    await logout(req('POST', warga));
    expect((await resident()).online).toBe(false);
  });
});
