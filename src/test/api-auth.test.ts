/// <reference types="vite/client" />
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getDb, initSchema } from '../lib/db';
import { createSession, seedDefaultUsers } from '../lib/auth';

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = ':memory:';
});

// Every route except auth/*, so a new unguarded route fails this test
const modules = import.meta.glob<Record<string, any>>(['../app/api/**/route.ts', '!../app/api/auth/**']);
const routes = Object.keys(modules).map((f) => f.slice('../app/api/'.length, -'/route.ts'.length));
const load = (route: string) => modules[`../app/api/${route}/route.ts`]();

const ADMIN_ONLY_READS = ['settings', 'audit-logs', 'users', 'ledger/[source]/[id]'];

let wargaToken: string;
let adminToken: string;

beforeAll(async () => {
  await initSchema(getDb());
  await seedDefaultUsers(getDb());
  wargaToken = (await createSession('USR-WARGA-A1')).token;
  adminToken = (await createSession('USR-ADMIN-1')).token;
});

async function call(route: string, method: string, token?: string): Promise<number> {
  const handler = (await load(route))[method];
  const req = new NextRequest(`http://localhost/api/${route}`, {
    method,
    headers: token ? { cookie: `paradessa_session=${token}` } : {},
  });
  return (await handler(req, { params: { id: 'x', code: 'A1' } })).status;
}

async function handlers(route: string): Promise<string[]> {
  const mod = await load(route);
  return ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].filter((m) => m in mod);
}

describe('API route authorization', () => {
  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(15);
  });

  it.each(routes)('%s rejects missing and forged sessions', async (route) => {
    for (const method of await handlers(route)) {
      expect(await call(route, method), method).toBe(401);
      expect(await call(route, method, 'forged'), method).toBe(401);
    }
  });

  it.each(routes)('%s limits residents to reading', async (route) => {
    for (const method of await handlers(route)) {
      // the presence heartbeat is the one write every logged-in user may make (their own row)
      const adminOnly = route !== 'presence' && (method !== 'GET' || ADMIN_ONLY_READS.includes(route));
      const status = await call(route, method, wargaToken);
      if (adminOnly) expect(status, method).toBe(403);
      else expect([401, 403], method).not.toContain(status);
    }
  });

  it.each(routes)('%s lets the treasurer read', async (route) => {
    if ((await handlers(route)).includes('GET')) {
      expect([401, 403]).not.toContain(await call(route, 'GET', adminToken));
    }
  });
});
