import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { planPayment } from '@/lib/dues-posting';
import { BULAN_INDONESIA } from '@/lib/format';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request, 'admin');
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const body = await request.json();
    const { house_code, amount, date, target_month } = body;

    if (!house_code) {
      return NextResponse.json({ success: false, error: 'Kode rumah wajib diisi' }, { status: 400 });
    }

    const txDate = date || new Date().toISOString().slice(0, 10);
    const txYearMonth = txDate.slice(0, 7);

    const payAmount = parseInt(String(amount || 0), 10);
    const {
      subscriptions,
      unpaidDues: duesRows,
      lastPaidMonth,
      suggestedMonth,
      startMonth: effectiveTargetMonth,
      allocation: allocationResult,
      monthAmounts,
    } = await planPayment(db, house_code, payAmount, txYearMonth, target_month);

    // 4. Quick lunas calculation: how much is needed to pay all unpaid dues up to current month
    let quickLunasAmount = 0;
    for (const d of duesRows) {
      if (d.year_month <= txYearMonth) {
        quickLunasAmount += d.remaining;
      }
    }
    if (quickLunasAmount === 0) {
      quickLunasAmount = subscriptions.reduce((s, c) => s + c.amount, 0);
    }

    // 6. Existing house credit
    const creditRow = (await db.prepare('SELECT sum(amount) as total_credit FROM house_credits WHERE house_code = ?').get(house_code)) as any;

    // 7. Generate a list of available months for user dropdown selection
    // Include: suggestedMonth, plus range from 2025-10 to 2027-12
    const availableMonths: Array<{ value: string; label: string; isSuggested: boolean; isCurrent: boolean }> = [];
    const [curY, curM] = txYearMonth.split('-').map(Number);

    // Build 24 months window around current year
    const startWindowYear = curY - 1;
    for (let y = startWindowYear; y <= curY + 1; y++) {
      for (let m = 1; m <= 12; m++) {
        const ym = `${y}-${String(m).padStart(2, '0')}`;
        const isCurrent = ym === txYearMonth;
        const isSuggested = ym === suggestedMonth;
        let suffix = '';
        if (isCurrent && isSuggested) suffix = ' (Bulan Ini & Tertunggak)';
        else if (isCurrent) suffix = ' (Bulan Ini)';
        else if (isSuggested) suffix = ' (Saran Sistem)';

        availableMonths.push({
          value: ym,
          label: `${BULAN_INDONESIA[m]} ${y}${suffix}`,
          isSuggested,
          isCurrent,
        });
      }
    }

    return NextResponse.json({
      success: true,
      house_code,
      subscriptions,
      unpaidDues: duesRows,
      quickLunasAmount,
      existingCredit: creditRow?.total_credit || 0,
      suggestedMonth,
      effectiveTargetMonth,
      lastPaidMonth,
      availableMonths,
      preview: allocationResult,
      monthAmounts,
    }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
