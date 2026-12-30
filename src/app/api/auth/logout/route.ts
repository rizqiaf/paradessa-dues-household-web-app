import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { destroySession, getSessionUser } from '@/lib/auth';
import { markLoggedOut } from '@/lib/presence';

export async function POST(req: NextRequest) {
  try {
    const db = getDb();
    const token = req.cookies.get('paradessa_session')?.value;

    if (token) {
      // Best effort: a presence failure must never block logout
      try {
        const user = await getSessionUser(token, db);
        if (user) await markLoggedOut(user.id, db);
      } catch (err) {
        console.error('Failed to mark user offline:', err);
      }
      await destroySession(token, db);
    }

    const response = NextResponse.json({
      success: true,
      message: 'Berhasil logout.',
    });

    const isHttps = req.headers.get('x-forwarded-proto') === 'https' || req.nextUrl.protocol === 'https:';

    response.cookies.set('paradessa_session', '', {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    });

    return response;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}
