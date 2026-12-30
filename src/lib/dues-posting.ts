import { DatabaseClient } from './db';
import {
  calculateAutoAllocation,
  generateMonthComponents,
  getNextYearMonth,
  ProposedAllocation,
  SubscribedComponent,
  UnpaidDueItem,
} from './allocation';
import { FEE_PACKAGES } from './house-fees';

/** How a payment's money is posted to (and removed from) dues. */

const ALL_COMPONENTS: SubscribedComponent[] = [
  { component_name: 'Pokok', amount: 50000 },
  { component_name: 'Air', amount: 20000 },
  { component_name: 'Sampah', amount: 50000 },
];

export const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Which months a new payment would cover. Preview and save both use this. */
export async function planPayment(
  db: DatabaseClient,
  houseCode: string,
  amount: number,
  txMonth: string,
  targetMonth?: string | null
) {
  const subscriptions = await getSubscriptions(db, houseCode);
  const unpaidDues = (await db.prepare(`
    SELECT id, year_month, component_name, amount, paid_amount, (amount - paid_amount) as remaining
    FROM dues
    WHERE house_code = ? AND (amount - paid_amount) > 0
    ORDER BY year_month ASC
  `).all(houseCode)) as UnpaidDueItem[];
  const lastPaidRow = (await db.prepare('SELECT max(year_month) as last_paid FROM payment_allocations WHERE house_code = ?').get(houseCode)) as any;
  const lastPaidMonth: string | null = lastPaidRow?.last_paid || null;

  // Oldest unpaid due first, otherwise the month after the last one paid
  const suggestedMonth = unpaidDues[0]?.year_month ?? (lastPaidMonth ? getNextYearMonth(lastPaidMonth) : txMonth);
  const startMonth = targetMonth && YEAR_MONTH.test(targetMonth) ? targetMonth : suggestedMonth;

  const openDues = await getOpenDuesFrom(db, houseCode, startMonth, subscriptions);
  const allocation = calculateAutoAllocation(amount, openDues, subscriptions, txMonth, startMonth);

  // What each of the next 12 unpaid months still costs
  const byMonth = new Map<string, number>();
  for (const due of openDues) {
    if (due.remaining > 0) byMonth.set(due.year_month, (byMonth.get(due.year_month) || 0) + due.remaining);
  }
  const monthAmounts = Array.from(byMonth, ([year_month, remaining]) => ({ year_month, remaining })).slice(0, 12);

  return { subscriptions, unpaidDues, lastPaidMonth, suggestedMonth, startMonth, allocation, monthAmounts };
}

export async function getSubscriptions(db: DatabaseClient, houseCode: string): Promise<SubscribedComponent[]> {
  const rows = await db.prepare(`
    SELECT s.component_name, f.amount
    FROM house_subscriptions s
    JOIN fee_components f ON s.component_id = f.id
    WHERE s.house_code = ? AND s.is_active = 1
  `).all<SubscribedComponent>(houseCode);

  return rows.length > 0 ? rows : ALL_COMPONENTS;
}

/**
 * Bill these months at one fee package, so paying it counts as a full month.
 * Components another payment already put money on are kept.
 */
export async function billMonthsAt(
  db: DatabaseClient,
  house: { id: string; code: string },
  months: string[],
  fee: number
): Promise<SubscribedComponent[]> {
  const components = ALL_COMPONENTS.filter((c) => FEE_PACKAGES[fee].includes(c.component_name));
  for (const month of months) {
    await db.prepare('DELETE FROM dues WHERE house_code = ? AND year_month = ? AND paid_amount = 0').run(house.code, month);
    for (const c of components) {
      await db.prepare(`
        INSERT OR IGNORE INTO dues (id, house_id, house_code, year_month, component_id, component_name, amount, paid_amount, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'GEN', ?, ?, 0, 'belum bayar', datetime('now'), datetime('now'))
      `).run(`DUE-${house.code}-${month}-${c.component_name}`, house.id, house.code, month, c.component_name, c.amount);
    }
  }
  return components;
}

export async function applyAllocations(
  db: DatabaseClient,
  payment: { id: string; houseId: string; houseCode: string },
  allocations: ProposedAllocation[],
  subscriptions: SubscribedComponent[]
): Promise<void> {
  const { id: paymentId, houseId, houseCode } = payment;

  for (const alloc of allocations) {
    const allocId = `AL-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    await db.prepare(`
      INSERT INTO payment_allocations (id, payment_id, due_id, house_id, house_code, year_month, component_name, amount, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(allocId, paymentId, alloc.due_id || null, houseId, houseCode, alloc.year_month, alloc.component_name, alloc.amount);

    // Upsert due
    const existingDue = (await db.prepare(`
      SELECT id, amount, paid_amount FROM dues
      WHERE house_code = ? AND year_month = ? AND component_name = ?
    `).get(houseCode, alloc.year_month, alloc.component_name)) as any;

    if (existingDue) {
      const newPaid = existingDue.paid_amount + alloc.amount;
      const newStatus = newPaid >= existingDue.amount ? 'lunas' : (newPaid > 0 ? 'sebagian' : 'belum bayar');
      await db.prepare(`
        UPDATE dues
        SET paid_amount = ?, status = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(newPaid, newStatus, existingDue.id);
    } else {
      const dueId = `DUE-${houseCode}-${alloc.year_month}-${alloc.component_name}`;
      const sub = subscriptions.find((s) => s.component_name === alloc.component_name);
      const standardAmount = sub ? sub.amount : alloc.amount;
      const dueStatus = alloc.amount >= standardAmount ? 'lunas' : (alloc.amount > 0 ? 'sebagian' : 'belum bayar');
      await db.prepare(`
        INSERT INTO dues (id, house_id, house_code, year_month, component_id, component_name, amount, paid_amount, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'GEN', ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(house_code, year_month, component_name) DO UPDATE SET
          paid_amount = dues.paid_amount + excluded.paid_amount,
          status = CASE WHEN (dues.paid_amount + excluded.paid_amount) >= dues.amount THEN 'lunas' ELSE 'sebagian' END,
          updated_at = datetime('now')
      `).run(dueId, houseId, houseCode, alloc.year_month, alloc.component_name, standardAmount, alloc.amount, dueStatus);
    }
  }
}

/**
 * A month can be recorded as paid with no payment behind it (loaded from the treasurer's sheet).
 * Clear that so a payment marked on the month takes its place instead of counting as a second one.
 */
export async function releaseUnbackedPaid(db: DatabaseClient, houseCode: string, months: string[]): Promise<void> {
  for (const month of months) {
    await db.prepare(`
      UPDATE dues SET paid_amount = 0, status = 'belum bayar', updated_at = datetime('now')
      WHERE house_code = ? AND year_month = ?
        AND NOT EXISTS (SELECT 1 FROM payment_allocations a WHERE a.house_code = dues.house_code AND a.year_month = dues.year_month)
    `).run(houseCode, month);
  }
}

/** Undo everything a payment posted: dues, allocations and house credit. */
export async function reversePaymentPostings(db: DatabaseClient, paymentId: string): Promise<void> {
  const allocations = (await db.prepare('SELECT * FROM payment_allocations WHERE payment_id = ?').all(paymentId)) as any[];

  for (const a of allocations) {
    // Imported allocations use the component "Total" and have no dues row, so these match nothing.
    const key = [a.house_code, a.year_month, a.component_name];
    await db.prepare(`
      UPDATE dues SET
        paid_amount = max(0, paid_amount - ?),
        status = CASE
          WHEN max(0, paid_amount - ?) >= amount THEN 'lunas'
          WHEN max(0, paid_amount - ?) > 0 THEN 'sebagian'
          ELSE 'belum bayar'
        END,
        updated_at = datetime('now')
      WHERE house_code = ? AND year_month = ? AND component_name = ?
    `).run(a.amount, a.amount, a.amount, ...key);

    // Dues rows only exist because of payments; an untouched one would show up as false arrears.
    await db.prepare('DELETE FROM dues WHERE house_code = ? AND year_month = ? AND component_name = ? AND paid_amount = 0').run(...key);
  }

  await db.prepare('DELETE FROM payment_allocations WHERE payment_id = ?').run(paymentId);
  await db.prepare('DELETE FROM house_credits WHERE payment_id = ?').run(paymentId);
}

/**
 * What is still owed per component for 36 months from startMonth, including
 * fully paid ones (remaining 0) so that re-allocation skips them.
 */
export async function getOpenDuesFrom(
  db: DatabaseClient,
  houseCode: string,
  startMonth: string,
  subscriptions: SubscribedComponent[]
): Promise<UnpaidDueItem[]> {
  const dues = (await db.prepare('SELECT * FROM dues WHERE house_code = ? AND year_month >= ?').all(houseCode, startMonth)) as any[];
  const imported = (await db.prepare(`
    SELECT year_month, sum(amount) as paid FROM payment_allocations
    WHERE house_code = ? AND year_month >= ? AND component_name = 'Total'
    GROUP BY year_month
  `).all(houseCode, startMonth)) as any[];

  const items: UnpaidDueItem[] = [];
  let month = startMonth;
  for (let i = 0; i < 36; i++) {
    let importedCredit: number = imported.find((r) => r.year_month === month)?.paid || 0;
    const expected = generateMonthComponents(month, subscriptions);
    // A month already billed keeps what it was billed, even if the house's fee changed since
    const billedOnly = dues
      .filter((d) => d.year_month === month && !expected.some((e) => e.component_name === d.component_name))
      .map((d) => ({ year_month: month, component_name: d.component_name, amount: d.amount }));
    for (const item of [...expected, ...billedOnly]) {
      const due = dues.find((d) => d.year_month === month && d.component_name === item.component_name);
      const amount: number = due ? due.amount : item.amount;
      const paid: number = due ? due.paid_amount : 0;
      const fromImport = Math.min(importedCredit, Math.max(0, amount - paid));
      importedCredit -= fromImport;
      items.push({
        ...item,
        id: due?.id,
        amount,
        paid_amount: paid + fromImport,
        remaining: Math.max(0, amount - paid - fromImport),
      });
    }
    month = getNextYearMonth(month);
  }
  return items;
}
