import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getLedgerEntry, updateLedgerEntry, LedgerEditError } from '@/lib/ledger-edit';

export const dynamic = 'force-dynamic';

type Context = { params: { source: string; id: string } };

function errorResponse(error: any) {
  const status = error instanceof LedgerEditError ? error.status : 500;
  return NextResponse.json({ success: false, error: error.message }, { status });
}

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const auth = await requireUser(request, 'admin');
    if (auth instanceof NextResponse) return auth;

    const data = await getLedgerEntry(params.source, params.id);
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const auth = await requireUser(request, 'admin');
    if (auth instanceof NextResponse) return auth;

    const body = await request.json();
    const result = await updateLedgerEntry(params.source, params.id, body, auth.name);
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return errorResponse(error);
  }
}
