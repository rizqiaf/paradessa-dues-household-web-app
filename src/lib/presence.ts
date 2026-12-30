import { getDb, DatabaseClient } from './db';
import { ONLINE_WINDOW_MS, OnlineUser } from './presence-config';

const ready = new WeakMap<DatabaseClient, Promise<void>>();

/** The deployed database is never re-initialised, so the table is created on first use. */
function ensureTable(db: DatabaseClient): Promise<void> {
  let promise = ready.get(db);
  if (!promise) {
    promise = db.exec(`
      CREATE TABLE IF NOT EXISTS user_presence (
        user_id TEXT PRIMARY KEY,
        last_seen_at TEXT NOT NULL,
        logged_out INTEGER NOT NULL DEFAULT 0
      );
    `);
    promise.catch(() => ready.delete(db));
    ready.set(db, promise);
  }
  return promise;
}

export async function markSeen(userId: string, db: DatabaseClient = getDb()): Promise<void> {
  await ensureTable(db);
  await db.prepare(`
    INSERT INTO user_presence (user_id, last_seen_at, logged_out) VALUES (?, ?, 0)
    ON CONFLICT(user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, logged_out = 0
  `).run(userId, new Date().toISOString());
}

export async function markLoggedOut(userId: string, db: DatabaseClient = getDb()): Promise<void> {
  await ensureTable(db);
  await db.prepare('UPDATE user_presence SET logged_out = 1 WHERE user_id = ?').run(userId);
}

export async function getPresence(db: DatabaseClient = getDb()) {
  await ensureTable(db);
  const rows = (await db.prepare('SELECT user_id, last_seen_at, logged_out FROM user_presence').all()) as any[];
  const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();
  return new Map(
    rows.map((r) => [
      r.user_id as string,
      { last_seen_at: r.last_seen_at as string, online: !r.logged_out && r.last_seen_at > since },
    ])
  );
}

export async function getOnlineUsers(db: DatabaseClient = getDb()): Promise<OnlineUser[]> {
  const presence = await getPresence(db);
  const users = (await db
    .prepare('SELECT id, name, role, house_code FROM users WHERE is_active = 1 ORDER BY role, house_code, name')
    .all()) as unknown as OnlineUser[];
  return users
    .filter((u) => presence.get(u.id)?.online)
    .map((u) => ({ id: u.id, name: u.name, role: u.role, house_code: u.house_code }));
}
