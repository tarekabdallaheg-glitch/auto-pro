// AUTO PRO phase 3 - expenses. Each expense also writes a cash-ledger row in the same transaction.
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';
import { positiveInt, checkMethod, cleanText, inRange } from '../phase3/common.js';

export const EXPENSE_CATEGORIES = {
  rent: 'إيجار', salaries: 'مرتبات', electricity: 'كهرباء', water: 'مياه', internet: 'إنترنت واتصالات',
  transport: 'نقل وشحن', maintenance: 'صيانة المحل', supplies: 'مستلزمات', taxes: 'ضرائب ورسوم', other: 'أخرى',
};

export async function addExpense(db, { category, amountPiastres, method = 'cash', note = null, expenseDate = null }) {
  if (!EXPENSE_CATEGORIES[category]) throw new Error('اختر بند المصروف.');
  const amount = positiveInt(amountPiastres, 'مبلغ المصروف غير صالح.');
  checkMethod(method);
  let date = nowIso();
  if (expenseDate) {
    const d = new Date(expenseDate);
    if (Number.isNaN(d.getTime())) throw new Error('تاريخ المصروف غير صالح.');
    date = d.toISOString();
  }
  const id = uuid();
  await db.transaction('rw', [db.expenses, db.cashTransactions, db.auditLogs], async () => {
    const createdAt = nowIso();
    await db.expenses.add({ id, category, amountPiastres: amount, method, note: cleanText(note), expenseDate: date, status: 'active', createdAt });
    await db.cashTransactions.add({
      id: uuid(), type: 'expense', direction: 'out', amountPiastres: amount, method,
      refType: 'expense', refId: id, description: `مصروف: ${EXPENSE_CATEGORIES[category]}`, createdAt,
    });
    await logAudit(db, { action: 'expense.added', entityType: 'expense', entityId: id, details: { category, amount, method } });
  });
  return id;
}

// An expense is never deleted: it is marked void and the cash movement is reversed.
export async function voidExpense(db, id, reason) {
  const why = cleanText(reason, { required: true, message: 'سبب الإلغاء مطلوب.', max: 120 });
  await db.transaction('rw', [db.expenses, db.cashTransactions, db.auditLogs], async () => {
    const e = await db.expenses.get(id);
    if (!e) throw new Error('المصروف غير موجود.');
    if (e.status !== 'active') throw new Error('المصروف ملغى بالفعل.');
    const createdAt = nowIso();
    await db.expenses.update(id, { status: 'voided', voidReason: why, voidedAt: createdAt });
    await db.cashTransactions.add({
      id: uuid(), type: 'expense_void', direction: 'in', amountPiastres: e.amountPiastres, method: e.method,
      refType: 'expense', refId: id, description: `إلغاء مصروف: ${why}`, createdAt,
    });
    await logAudit(db, { action: 'expense.voided', entityType: 'expense', entityId: id, details: { reason: why } });
  });
}

export async function listExpenses(db, { range = null, includeVoided = false } = {}) {
  return (await db.expenses.toArray())
    .filter((e) => (includeVoided || e.status === 'active') && inRange(e.expenseDate, range))
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
}

export async function expenseTotals(db, range = null) {
  const rows = await listExpenses(db, { range });
  const byCategory = {};
  let total = 0;
  for (const e of rows) {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amountPiastres;
    total += e.amountPiastres;
  }
  return { total, byCategory, count: rows.length };
}
