import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getDb, recordAuditLog } from '@/lib/db';
import { applyAllocations, planPayment, YEAR_MONTH } from '@/lib/dues-posting';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const { searchParams } = new URL(request.url);
    const houseCode = searchParams.get('house_code');
    const limit = parseInt(searchParams.get('limit') || '100', 10);

    let query = 'SELECT * FROM payments';
    const params: any[] = [];
    if (houseCode) {
      query += ' WHERE house_code = ?';
      params.push(houseCode);
    }
    query += ' ORDER BY date DESC, created_at DESC LIMIT ?';
    params.push(limit);

    const payments = (await db.prepare(query).all(...params)) as any[];

    // Fetch allocations for these payments
    const paymentIds = payments.map((p) => p.id);
    let allocationsByPayment: Record<string, any[]> = {};
    if (paymentIds.length > 0) {
      const placeholders = paymentIds.map(() => '?').join(',');
      const allocRows = (await db.prepare(`SELECT * FROM payment_allocations WHERE payment_id IN (${placeholders})`).all(...paymentIds)) as any[];
      for (const a of allocRows) {
        if (!allocationsByPayment[a.payment_id]) allocationsByPayment[a.payment_id] = [];
        allocationsByPayment[a.payment_id].push(a);
      }
    }

    const result = payments.map((p) => ({
      ...p,
      allocations: allocationsByPayment[p.id] || [],
    }));

    return NextResponse.json({ success: true, data: result }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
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
    const {
      house_code,
      payer_name,
      amount,
      date,
      method = 'transfer',
      proof_photo,
      note,
      target_month,
    } = body;

    if (!house_code || !Number.isSafeInteger(amount) || amount <= 0) {
      return NextResponse.json({ success: false, error: 'Rumah dan nominal pembayaran valid wajib diisi' }, { status: 400 });
    }
    if (target_month && target_month !== 'auto' && !YEAR_MONTH.test(target_month)) {
      return NextResponse.json({ success: false, error: 'Bulan tujuan tidak valid' }, { status: 400 });
    }

    const txDate = date || new Date().toISOString().slice(0, 10);
    const txYearMonth = txDate.slice(0, 7);

    // Check month lock
    const lock = (await db.prepare("SELECT status FROM month_locks WHERE year_month = ? AND status = 'terkunci'").get(txYearMonth)) as any;
    if (lock) {
      return NextResponse.json({
        success: false,
        error: `Bulan ${txYearMonth} telah dikunci (laporan dipublikasikan). Buka kunci bulan terlebih dahulu di menu Pengaturan.`,
      }, { status: 403 });
    }

    const paymentId = `PAY-${Date.now()}`;
    const paymentNumber = `PAY-${txDate.replace(/-/g, '')}-${Math.floor(Math.random() * 900 + 100)}`;

    // One payment can write many months, so it is saved completely or not at all
    const saved = await db.transaction(async (tx) => {
      const house = (await tx.prepare('SELECT id, code FROM houses WHERE code = ?').get(house_code)) as any;
      const houseId = house ? house.id : `H-${house_code}`;
      if (!house) {
        await tx.prepare(`
          INSERT INTO houses (id, code, block, status, created_at, updated_at)
          VALUES (?, ?, ?, 'dihuni', datetime('now'), datetime('now'))
        `).run(houseId, house_code, house_code.charAt(0));
      }

      // 1. Insert payment record
      await tx.prepare(`
        INSERT INTO payments (id, payment_number, date, house_id, house_code, payer_name, amount, method, proof_photo, note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `).run(paymentId, paymentNumber, txDate, houseId, house_code, payer_name || `Warga ${house_code}`, amount, method, proof_photo || null, note || null);

      // 2. Allocate across months and update dues
      const { subscriptions, allocation } = await planPayment(tx, house_code, amount, txYearMonth, target_month);
      await applyAllocations(tx, { id: paymentId, houseId, houseCode: house_code }, allocation.allocations, subscriptions);

      // 3. Overpayment becomes house credit
      if (allocation.houseCredit > 0) {
        await tx.prepare(`
          INSERT INTO house_credits (id, house_id, house_code, payment_id, amount, note, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'Kelebihan pembayaran', datetime('now'), datetime('now'))
        `).run(`CR-${paymentId}`, houseId, house_code, paymentId, allocation.houseCredit);
      }

      // 4. Audit log
      await recordAuditLog('Bendahara', 'CREATE', 'payment', paymentId, null, {
        paymentNumber,
        house_code,
        amount,
        date: txDate,
        allocationsCount: allocation.allocations.length,
        credit: allocation.houseCredit,
      }, tx);

      return allocation;
    });

    return NextResponse.json({
      success: true,
      paymentId,
      paymentNumber,
      houseCreditAmount: saved.houseCredit,
      allocationsCount: saved.allocations.length,
      coverageSummary: saved.coverageSummary,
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
