import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { markSeen } from '@/lib/presence';

// Heartbeat: any logged-in user reports only themselves
export async function POST(req: NextRequest) {
  try {
    const db = getDb();
    const user = await requireUser(req, undefined, db);
    if (user instanceof NextResponse) return user;

    await markSeen(user.id, db);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
