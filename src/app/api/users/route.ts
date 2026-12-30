import { NextRequest, NextResponse } from 'next/server';
import { getDb, recordAuditLog } from '@/lib/db';
import { requireUser, hashPassword, seedDefaultUsers } from '@/lib/auth';
import { normalizeHouseCode } from '@/lib/format';
import { getPresence } from '@/lib/presence';

export async function GET(req: NextRequest) {
  try {
    const db = getDb();
    await seedDefaultUsers(db);

    const currentUser = await requireUser(req, 'admin', db);
    if (currentUser instanceof NextResponse) return currentUser;

    const rows = (await db.prepare(`
      SELECT id, username, name, role, house_code, phone, email, is_active, created_at, updated_at
      FROM users
      ORDER BY role ASC, house_code ASC, username ASC
    `).all()) as any[];

    const presence = await getPresence(db);
    const users = rows.map((u: any) => ({
      ...u,
      is_active: Boolean(u.is_active),
      last_seen_at: presence.get(u.id)?.last_seen_at ?? null,
      online: Boolean(u.is_active) && (presence.get(u.id)?.online ?? false),
    }));

    return NextResponse.json({
      success: true,
      data: users,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = getDb();
    await seedDefaultUsers(db);

    const currentUser = await requireUser(req, 'admin', db);
    if (currentUser instanceof NextResponse) return currentUser;

    const body = await req.json();
    const { username, name, password, role, house_code, phone, email } = body;

    if (!username || !name || !password) {
      return NextResponse.json(
        { success: false, error: 'Username, Nama Lengkap, dan Password wajib diisi.' },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { success: false, error: 'Password minimal 6 karakter.' },
        { status: 400 }
      );
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const cleanHouse = house_code ? normalizeHouseCode(String(house_code)) : null;
    const userRole = role === 'admin' ? 'admin' : 'warga';

    // Check unique username
    const existing = await db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(cleanUsername);
    if (existing) {
      return NextResponse.json(
        { success: false, error: `Username "${cleanUsername}" sudah digunakan.` },
        { status: 400 }
      );
    }

    const userId = `USR-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const passwordHash = hashPassword(password);
    const now = new Date().toISOString();

    await db.prepare(`
      INSERT INTO users (id, username, name, role, house_code, password_hash, phone, email, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      userId,
      cleanUsername,
      String(name).trim(),
      userRole,
      cleanHouse,
      passwordHash,
      phone ? String(phone).trim() : null,
      email ? String(email).trim().toLowerCase() : null,
      now,
      now
    );

    await recordAuditLog(currentUser.name, 'CREATE', 'user', userId, null, {
      username: cleanUsername,
      name,
      role: userRole,
      house_code: cleanHouse,
    }, db);

    return NextResponse.json({
      success: true,
      message: `Pengguna "${name}" berhasil dibuat.`,
      userId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}
