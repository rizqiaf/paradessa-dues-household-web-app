import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getDb, recordAuditLog } from '@/lib/db';
import { generateMonthlyReportData, generateWhatsAppReportSummary } from '@/lib/monthly-report';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const { searchParams } = new URL(request.url);
    const now = new Date();
    const year = parseInt(searchParams.get('year') || String(now.getFullYear()), 10);
    const month = parseInt(searchParams.get('month') || String(now.getMonth() + 1), 10);

    const reportData = await generateMonthlyReportData(year, month, db);
    const whatsAppText = generateWhatsAppReportSummary(reportData);

    return NextResponse.json({
      success: true,
      report: reportData,
      whatsAppText,
    }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request, 'admin');
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const body = await request.json();
    const { year, month, action = 'publish', notes } = body;

    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ success: false, error: 'Tahun dan bulan wajib diisi' }, { status: 400 });
    }

    const yearMonth = `${year}-${String(month).padStart(2, '0')}`;
    const reportData = await generateMonthlyReportData(year, month, db);

    if (action === 'publish' || action === 'lock') {
      await db.prepare(`
        INSERT INTO month_locks (id, year_month, status, locked_by, locked_at, closing_balance_at_lock, notes, created_at)
        VALUES (?, ?, 'terkunci', 'Bendahara', datetime('now'), ?, ?, datetime('now'))
        ON CONFLICT(year_month) DO UPDATE SET
          status = 'terkunci',
          locked_by = 'Bendahara',
          locked_at = datetime('now'),
          closing_balance_at_lock = excluded.closing_balance_at_lock,
          notes = excluded.notes
      `).run(`LOCK-${yearMonth}`, yearMonth, reportData.summary.saldoAkhir, notes || 'Laporan bulanan telah dipublikasikan');

      await recordAuditLog('Bendahara', 'LOCK', 'month_report', yearMonth, null, {
        status: 'terkunci',
        closingBalance: reportData.summary.saldoAkhir,
      }, db);

      return NextResponse.json({ success: true, message: `Laporan ${yearMonth} berhasil dipublikasikan dan dikunci.`, isLocked: true });
    } else if (action === 'unlock') {
      await db.prepare(`
        UPDATE month_locks
        SET status = 'draft', locked_by = NULL, locked_at = NULL
        WHERE year_month = ?
      `).run(yearMonth);

      await recordAuditLog('Bendahara', 'UNLOCK', 'month_report', yearMonth, { status: 'terkunci' }, { status: 'draft' }, db);

      return NextResponse.json({ success: true, message: `Kunci laporan ${yearMonth} telah dibuka. Transaksi dapat diubah.`, isLocked: false });
    }

    return NextResponse.json({ success: false, error: 'Aksi tidak valid' }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
