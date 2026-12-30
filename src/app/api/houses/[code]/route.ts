import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getDb, recordAuditLog } from '@/lib/db';
import { FEE_PACKAGES, FULL_FEE } from '@/lib/house-fees';
import { normalizeHouseCode, formatRupiah, formatTanggal, formatBulanTahun } from '@/lib/format';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { code: string } }) {
  try {
    const auth = await requireUser(request);
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const code = normalizeHouseCode(params.code);

    const house = (await db.prepare('SELECT * FROM houses WHERE code = ?').get(code)) as any;
    if (!house) {
      return NextResponse.json({ success: false, error: 'Rumah tidak ditemukan' }, { status: 404 });
    }

    // Residents history
    const residents = (await db.prepare('SELECT * FROM residents WHERE house_code = ? ORDER BY start_date ASC').all(code)) as any[];

    // Subscriptions
    const subscriptions = (await db.prepare(`
      SELECT s.*, f.amount
      FROM house_subscriptions s
      JOIN fee_components f ON s.component_id = f.id
      WHERE s.house_code = ?
    `).all(code)) as any[];

    // Dues history
    const dues = (await db.prepare(`
      SELECT * FROM dues
      WHERE house_code = ?
      ORDER BY year_month ASC
    `).all(code)) as any[];

    // Payments history
    const payments = (await db.prepare(`
      SELECT * FROM payments
      WHERE house_code = ?
      ORDER BY date DESC, created_at DESC
    `).all(code)) as any[];

    // Payment allocations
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

    // Credits
    const credits = (await db.prepare('SELECT * FROM house_credits WHERE house_code = ? ORDER BY created_at DESC').all(code)) as any[];
    const totalCredit = credits.reduce((sum, c) => sum + c.amount, 0);

    // Advances associated with this house
    const advances = (await db.prepare('SELECT * FROM advances WHERE house_code = ? ORDER BY date DESC').all(code)) as any[];

    // Outstanding unpaid dues list
    const unpaidDues = dues.filter((d) => (d.amount - d.paid_amount) > 0);
    const totalOwed = unpaidDues.reduce((sum, d) => sum + (d.amount - d.paid_amount), 0);

    // Current active resident
    const activeResident = residents.find((r) => r.is_active) || residents[residents.length - 1] || null;

    // Printable Statement (Surat Tagihan) Data
    const statement = {
      title: 'SURAT TAGIHAN IURAN WARGA',
      clusterName: 'Paradessa Habitat',
      clusterAddress: 'Jl. Desa Banda Asri RT.02/RW.09, Desa Pananjung, Kec. Cangkuang, Kab. Bandung, Jawa Barat 40238',
      statementNumber: `TAG-${code}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      date: formatTanggal(new Date().toISOString().slice(0, 10), false),
      houseCode: code,
      recipientName: activeResident ? activeResident.name : `Penghuni Blok ${code}`,
      recipientPhone: activeResident?.phone || '-',
      handoverDate: house.handover_date ? formatTanggal(house.handover_date, false) : '-',
      totalOutstanding: totalOwed,
      totalCredit,
      netPayable: Math.max(0, totalOwed - totalCredit),
      unpaidItems: unpaidDues.map((d) => ({
        yearMonth: d.year_month,
        periodLabel: formatBulanTahun(d.year_month),
        component: d.component_name,
        amount: d.amount,
        paid: d.paid_amount,
        remaining: d.amount - d.paid_amount,
      })),
      bankInfo: {
        bankName: 'BCA',
        accountNumber: '123-456-7890',
        accountHolder: 'Bendahara Paradessa Habitat',
      },
    };

    return NextResponse.json({
      success: true,
      house,
      residents,
      activeResident,
      subscriptions,
      totalOwed,
      totalCredit,
      netOutstanding: Math.max(0, totalOwed - totalCredit),
      timeline: {
        payments: payments.map((p) => ({ ...p, allocations: allocationsByPayment[p.id] || [] })),
        dues,
        unpaidDues,
        credits,
        advances,
      },
      statement,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

/** Edit a house and its current resident. Fields left out of the body keep their value. */
export async function PUT(request: NextRequest, { params }: { params: { code: string } }) {
  try {
    const auth = await requireUser(request, 'admin');
    if (auth instanceof NextResponse) return auth;

    const db = getDb();
    const code = normalizeHouseCode(params.code);
    const body = await request.json();
    const house = (await db.prepare('SELECT * FROM houses WHERE code = ?').get(code)) as any;
    if (!house) {
      return NextResponse.json({ success: false, error: 'Rumah tidak ditemukan' }, { status: 404 });
    }
    // The same resident the house list shows
    const resident = (await db.prepare('SELECT * FROM residents WHERE house_code = ? ORDER BY is_active DESC, start_date DESC LIMIT 1').get(code)) as any;

    const text = (key: string, current: string | null) =>
      body[key] === undefined ? current : String(body[key] ?? '').trim() || null;
    const status = text('status', house.status);
    const handover = text('handover_date', house.handover_date);
    const name = text('resident_name', resident?.name ?? null);
    const phone = text('phone', resident?.phone ?? null);

    const invalid = !['dihuni', 'kosong', 'kantor'].includes(status as string) ? 'Status rumah tidak valid'
      : handover && !/^\d{4}-\d{2}-\d{2}$/.test(handover) ? 'Tanggal serah terima tidak valid'
      : resident && !name ? 'Nama penghuni wajib diisi'
      : body.monthly_fee !== undefined && !FEE_PACKAGES[body.monthly_fee] ? 'Iuran per bulan tidak valid'
      : null;
    if (invalid) return NextResponse.json({ success: false, error: invalid }, { status: 400 });

    await db.transaction(async (tx) => {
      await tx.prepare(`UPDATE houses SET status = ?, handover_date = ?, updated_at = datetime('now') WHERE code = ?`)
        .run(status, handover, code);
      if (resident) {
        await tx.prepare('UPDATE residents SET name = ?, phone = ? WHERE id = ?').run(name, phone, resident.id);
      } else if (name) {
        await tx.prepare(`
          INSERT INTO residents (id, house_id, house_code, name, phone, start_date, is_active, created_at)
          VALUES (?, ?, ?, ?, ?, coalesce(?, date('now')), 1, datetime('now'))
        `).run(`R-${code}-${Date.now()}`, house.id, code, name, phone, handover);
      }
      // Applies to dues created from now on; months already billed keep their amount
      if (body.monthly_fee !== undefined) {
        await tx.prepare('DELETE FROM house_subscriptions WHERE house_code = ?').run(code);
        for (const component of body.monthly_fee === FULL_FEE ? [] : FEE_PACKAGES[body.monthly_fee]) {
          await tx.prepare(`
            INSERT INTO house_subscriptions (id, house_id, house_code, component_id, component_name, effective_from, is_active)
            VALUES (?, ?, ?, ?, ?, date('now'), 1)
          `).run(`SUB-${code}-${component}`, house.id, code, `FC-${component.toUpperCase()}`, component);
        }
      }
      await recordAuditLog(auth.name, 'UPDATE', 'house', house.id,
        { status: house.status, handover_date: house.handover_date, resident_name: resident?.name, phone: resident?.phone },
        { status, handover_date: handover, resident_name: name, phone, monthly_fee: body.monthly_fee }, tx);
    });

    return NextResponse.json({ success: true, code });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
