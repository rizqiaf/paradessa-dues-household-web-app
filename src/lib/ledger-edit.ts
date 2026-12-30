import { DatabaseClient, getDb, recordAuditLog } from './db';
import { calculateAutoAllocation } from './allocation';
import { FEE_PACKAGES } from './house-fees';
import { applyAllocations, billMonthsAt, releaseUnbackedPaid, getOpenDuesFrom, getSubscriptions, reversePaymentPostings, YEAR_MONTH } from './dues-posting';
import { normalizeHouseCode } from './format';
import { LedgerItem } from './types';

/** Editing a cash ledger entry, keeping dues, credits and advances consistent with it. */

export type LedgerSource = LedgerItem['source_table'];

const TABLES: Record<LedgerSource, string> = {
  payment: 'payments',
  expense: 'expenses',
  other_income: 'other_income',
  advance_settlement: 'advance_settlements',
};

export class LedgerEditError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function getLedgerEntry(source: string, id: string, db: DatabaseClient = getDb()): Promise<any> {
  if (!Object.prototype.hasOwnProperty.call(TABLES, source)) {
    throw new LedgerEditError('Jenis transaksi tidak dikenal', 404);
  }
  const row = (await db.prepare(`SELECT * FROM ${TABLES[source as LedgerSource]} WHERE id = ?`).get(id)) as any;
  // Dues offsets move no cash, so they are not ledger entries
  if (!row || (source === 'advance_settlement' && row.settlement_type !== 'cash')) {
    throw new LedgerEditError('Transaksi tidak ditemukan', 404);
  }
  if (source !== 'payment') return { ...row };

  const months = (await db.prepare('SELECT DISTINCT year_month FROM payment_allocations WHERE payment_id = ? ORDER BY year_month')
    .all(id)) as Array<{ year_month: string }>;
  return { ...row, months: months.map((m) => m.year_month) };
}

function requiredText(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new LedgerEditError(`${label} wajib diisi`);
  return text;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function validDate(value: unknown): string {
  const date = typeof value === 'string' ? value : '';
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new LedgerEditError('Tanggal tidak valid');
  }
  return date;
}

function validAmount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new LedgerEditError('Nominal harus berupa angka bulat lebih dari 0');
  }
  return value;
}

/** Dues months the treasurer marked for a payment, oldest first. */
function validMonths(value: unknown): string[] {
  const months = Array.isArray(value) ? Array.from(new Set(value)).sort() : [];
  if (months.length === 0 || !months.every((m) => typeof m === 'string' && YEAR_MONTH.test(m))) {
    throw new LedgerEditError('Pilih minimal satu bulan yang dibayar');
  }
  const [firstYear, lastYear] = [months[0], months[months.length - 1]].map((m) => Number((m as string).slice(0, 4)));
  if (lastYear - firstYear > 1) throw new LedgerEditError('Rentang bulan yang dipilih terlalu panjang');
  return months as string[];
}

async function assertUnlocked(db: DatabaseClient, ...dates: string[]) {
  for (const month of Array.from(new Set(dates.map((d) => d.slice(0, 7))))) {
    const lock = await db.prepare("SELECT 1 FROM month_locks WHERE year_month = ? AND status = 'terkunci'").get(month);
    if (lock) {
      throw new LedgerEditError(`Bulan ${month} telah dikunci. Buka kunci bulan terlebih dahulu di menu Pengaturan.`, 403);
    }
  }
}

/**
 * Fields left out of `changes` keep their current value.
 * Returns `allocationSummary` when a payment's dues allocation was recalculated.
 */
export async function updateLedgerEntry(
  source: string,
  id: string,
  changes: Record<string, unknown>,
  userName: string,
  db: DatabaseClient = getDb()
): Promise<{ allocationSummary?: string }> {
  return db.transaction(async (tx) => {
    const before = await getLedgerEntry(source, id, tx);
    const next = { ...before, ...changes };
    const date = validDate(next.date);
    const amount = validAmount(next.amount);
    const note = optionalText(next.note);
    // Moving dues to other months or another house moves no cash, so a published month allows only that
    const duesOnly = source === 'payment'
      && date === before.date
      && amount === before.amount
      && note === optionalText(before.note)
      && next.method === before.method
      && optionalText(next.payer_name) === optionalText(before.payer_name);
    if (!duesOnly) await assertUnlocked(tx, before.date, date);

    const result: { allocationSummary?: string } = {};

    switch (source as LedgerSource) {
      case 'expense': {
        const category = requiredText(next.category, 'Kategori');
        await tx.prepare(`
          UPDATE expenses SET date = ?, amount = ?, category = ?, description = ?, payee = ?, note = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(date, amount, category, requiredText(next.description, 'Keterangan'), optionalText(next.payee), note, id);
        await tx.prepare('INSERT OR IGNORE INTO expense_categories (id, name, is_default) VALUES (?, ?, 0)')
          .run(`CAT-${Date.now()}`, category);
        break;
      }

      case 'other_income': {
        await tx.prepare(`
          UPDATE other_income SET date = ?, amount = ?, category = ?, description = ?, payer = ?, note = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(date, amount, requiredText(next.category, 'Kategori'), requiredText(next.description, 'Keterangan'), optionalText(next.payer), note, id);
        break;
      }

      case 'advance_settlement': {
        const advance = (await tx.prepare('SELECT * FROM advances WHERE id = ?').get(before.advance_id)) as any;
        if (!advance) throw new LedgerEditError('Data talangan tidak ditemukan', 404);
        const settled = advance.settled_amount - before.amount + amount;
        const balance = advance.total_amount - settled;
        if (balance < 0) {
          throw new LedgerEditError(`Nominal melebihi sisa talangan (maksimal ${amount + balance})`);
        }
        await tx.prepare('UPDATE advance_settlements SET date = ?, amount = ?, note = ? WHERE id = ?').run(date, amount, note, id);
        await tx.prepare(`UPDATE advances SET settled_amount = ?, balance = ?, status = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(settled, balance, balance === 0 ? 'settled' : 'active', advance.id);
        break;
      }

      case 'payment': {
        const payerName = requiredText(next.payer_name, 'Nama pembayar');
        const method = next.method;
        if (method !== 'transfer' && method !== 'cash') throw new LedgerEditError('Metode pembayaran tidak valid');
        const houseCode = normalizeHouseCode(requiredText(next.house_code, 'Rumah'));
        const house = (await tx.prepare('SELECT id FROM houses WHERE code = ?').get(houseCode)) as any;
        if (!house) throw new LedgerEditError(`Rumah ${houseCode} tidak ditemukan`);

        await tx.prepare(`
          UPDATE payments SET date = ?, amount = ?, house_id = ?, house_code = ?, payer_name = ?, method = ?, note = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(date, amount, house.id, houseCode, payerName, method, note, id);

        // What counts as a full month for the marked months, when it differs from the house's fee
        const fee = changes.monthly_fee === undefined ? null : Number(changes.monthly_fee);
        if (fee !== null && !FEE_PACKAGES[fee]) throw new LedgerEditError('Iuran per bulan tidak valid');

        // Newly marked months or a chosen fee win. Otherwise only money or house changes move dues.
        const marked = fee !== null || (changes.months !== undefined && String(changes.months) !== String(before.months))
          ? validMonths(next.months)
          : null;
        if (!marked && amount === before.amount && houseCode === before.house_code) break;

        const startMonth: string = marked?.[0] ?? before.months[0] ?? date.slice(0, 7);

        await reversePaymentPostings(tx, id);
        if (marked) await releaseUnbackedPaid(tx, houseCode, marked);
        const subscriptions = fee !== null
          ? await billMonthsAt(tx, { id: house.id, code: houseCode }, marked!, fee)
          : await getSubscriptions(tx, houseCode);
        const openDues = await getOpenDuesFrom(tx, houseCode, startMonth, subscriptions);
        // With marked months the money goes only there: no other months are generated, the rest becomes credit
        const allocation = marked
          ? calculateAutoAllocation(amount, openDues.filter((d) => marked.includes(d.year_month)), [], date.slice(0, 7))
          : calculateAutoAllocation(amount, openDues, subscriptions, date.slice(0, 7), startMonth);
        for (const month of marked ?? []) {
          if (allocation.monthsCovered.includes(month)) continue;
          const stillOwed = openDues.some((d) => d.year_month === month && d.remaining > 0);
          throw new LedgerEditError(stillOwed
            ? `Nominal tidak cukup untuk menutup bulan ${month}`
            : `Bulan ${month} sudah lunas oleh pembayaran lain`);
        }
        await applyAllocations(tx, { id, houseId: house.id, houseCode }, allocation.allocations, subscriptions);
        if (allocation.houseCredit > 0) {
          await tx.prepare(`
            INSERT INTO house_credits (id, house_id, house_code, payment_id, amount, note, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'Kelebihan pembayaran', datetime('now'), datetime('now'))
          `).run(`CR-${id}`, house.id, houseCode, id, allocation.houseCredit);
        }
        result.allocationSummary = allocation.coverageSummary;
        break;
      }
    }

    await recordAuditLog(userName, 'UPDATE', source, id, before, await getLedgerEntry(source, id, tx), tx);
    return result;
  });
}
