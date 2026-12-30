import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { markSeen, getOnlineUsers } from '@/lib/presence';

// Heartbeat: any logged-in user reports only themselves. Only the Bendahara gets back who else is online.
export async function POST(req: NextRequest) {
  try {
    const db = getDb();
    const user = await requireUser(req, undefined, db);
    if (user instanceof NextResponse) return user;

    await markSeen(user.id, db);
    const online = user.role === 'admin' ? await getOnlineUsers(db) : undefined;
    return NextResponse.json({ success: true, online });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
