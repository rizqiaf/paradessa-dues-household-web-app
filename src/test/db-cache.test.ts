import { describe, it, expect, vi } from 'vitest';
import { getDb } from '../lib/db';

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = 'http://turso.test';
});

describe('database connection', () => {
  it('tells Next.js never to cache database requests', async () => {
    const spy = vi.fn().mockImplementation(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', spy);

    await expect(getDb().prepare('SELECT 1').all()).rejects.toThrow();

    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) expect(call[1]).toEqual({ cache: 'no-store' });
    vi.unstubAllGlobals();
  });
});
