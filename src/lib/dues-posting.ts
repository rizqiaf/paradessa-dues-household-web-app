import { DatabaseClient } from './db';
import {
  generateMonthComponents,
  getNextYearMonth,
  ProposedAllocation,
  SubscribedComponent,
  UnpaidDueItem,
} from './allocation';

/** How a payment's money is posted to (and removed from) dues. */

export async function getSubscriptions(db: DatabaseClient, houseCode: string): Promise<SubscribedComponent[]> {
  const rows = await db.prepare(`
    SELECT s.component_name, f.amount
    FROM house_subscriptions s
    JOIN fee_components f ON s.component_id = f.id
    WHERE s.house_code = ? AND s.is_active = 1
  `).all<SubscribedComponent>(houseCode);

  return rows.length > 0 ? rows : [
    { component_name: 'Pokok', amount: 50000 },
    { component_name: 'Air', amount: 20000 },
    { component_name: 'Sampah', amount: 50000 },
  ];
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
    for (const item of generateMonthComponents(month, subscriptions)) {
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
