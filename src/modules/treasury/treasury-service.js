// AUTO PRO phase 3 - treasury: balances per payment method, ledger, owner deposits/withdrawals, transfers.
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';
import { getSetting } from '../../core/settings.js';
import { positiveInt, checkMethod, cleanText, inRange, METHODS } from '../phase3/common.js';

export const ENTRY_KINDS = {
  owner_deposit: { label: 'إيداع من المالك', direction: 'in' },
  owner_withdrawal: { label: 'سحب للمالك', direction: 'out' },
};

export const TYPE_LABELS = {
  sale: 'مبيعات', refund: 'مرتجع مبيعات', purchase: 'مشتريات', supplier_payment: 'سداد مورد',
  purchase_return: 'مرتجع مشتريات', expense: 'مصروف', expense_void: 'إلغاء مصروف',
  customer_payment: 'تحصيل من عميل', workorder: 'صيانة', owner_deposit: 'إيداع من المالك',
  owner_withdrawal: 'سحب للمالك', transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر',
};

// Balance per method. Cash starts from the "opening cash" setting; the others start at zero.
export async function getBalances(db) {
  const opening = Number(await getSetting(db, 'openingCashPiastres')) || 0;
  const bal = { cash: opening, card: 0, transfer: 0, wallet: 0 };
  for (const r of await db.cashTransactions.toArray()) {
    const m = METHODS.includes(r.method) ? r.method : 'cash';
    bal[m] += (r.direction === 'in' ? 1 : -1) * r.amountPiastres;
  }
  bal.total = bal.cash + bal.card + bal.transfer + bal.wallet;
  return bal;
}

async function methodBalance(db, method) {
  return (await getBalances(db))[method];
}

export async function addCashEntry(db, { kind, amountPiastres, method = 'cash', note = null }) {
  const info = ENTRY_KINDS[kind];
  if (!info) throw new Error('نوع الحركة غير معروف.');
  const amount = positiveInt(amountPiastres, 'المبلغ غير صالح.');
  checkMethod(method);
  return db.transaction('rw', [db.cashTransactions, db.settings, db.auditLogs], async () => {
    if (info.direction === 'out' && amount > await methodBalance(db, method)) {
      throw new Error('الرصيد غير كافٍ لهذا السحب.');
    }
    const id = uuid();
    await db.cashTransactions.add({
      id, type: kind, direction: info.direction, amountPiastres: amount, method,
      refType: 'treasury', refId: id, description: cleanText(note) || info.label, createdAt: nowIso(),
    });
    await logAudit(db, { action: `treasury.${kind}`, entityType: 'treasury', entityId: id, details: { amount, method } });
    return { id };
  });
}

// Move money between methods, e.g. cash deposited into the InstaPay/bank balance.
export async function transferBetween(db, { from, to, amountPiastres, note = null }) {
  checkMethod(from); checkMethod(to);
  if (from === to) throw new Error('اختر طريقتين مختلفتين للتحويل.');
  const amount = positiveInt(amountPiastres, 'المبلغ غير صالح.');
  return db.transaction('rw', [db.cashTransactions, db.settings, db.auditLogs], async () => {
    if (amount > await methodBalance(db, from)) throw new Error('الرصيد غير كافٍ للتحويل.');
    const createdAt = nowIso();
    const id = uuid();
    const description = cleanText(note) || 'تحويل بين الخزائن';
    await db.cashTransactions.add({ id: uuid(), type: 'transfer_out', direction: 'out', amountPiastres: amount, method: from, refType: 'transfer', refId: id, description, createdAt });
    await db.cashTransactions.add({ id: uuid(), type: 'transfer_in', direction: 'in', amountPiastres: amount, method: to, refType: 'transfer', refId: id, description, createdAt });
    await logAudit(db, { action: 'treasury.transfer', entityType: 'treasury', entityId: id, details: { from, to, amount } });
    return { id };
  });
}

export async function getLedger(db, { range = null, type = null, method = null, limit = 200 } = {}) {
  return (await db.cashTransactions.toArray())
    .filter((r) => inRange(r.createdAt, range) && (!type || r.type === type) && (!method || r.method === method))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export async function summarizeLedger(db, range = null) {
  const out = { in: 0, out: 0, byType: {} };
  for (const r of await db.cashTransactions.toArray()) {
    if (!inRange(r.createdAt, range)) continue;
    const dir = r.direction === 'in' ? 'in' : 'out';
    out[dir] += r.amountPiastres;
    (out.byType[r.type] ||= { in: 0, out: 0 })[dir] += r.amountPiastres;
  }
  out.net = out.in - out.out;
  return out;
}
