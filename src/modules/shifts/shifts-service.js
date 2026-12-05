// AUTO PRO phase 3 - cashier shifts. A shift is a time window: everything recorded in the cash
// ledger between open and close belongs to it, so phase 2 sales code needs no change.
import { uuid, nowIso } from '../../core/utilities.js';
import { nextNumber, logAudit } from '../../core/database.js';
import { nonNegativeInt, cleanText, METHODS } from '../phase3/common.js';

export async function getOpenShift(db) {
  return (await db.shifts.where('status').equals('open').first()) || null;
}

export async function openShift(db, { openingCashPiastres = 0, cashier = '', note = null } = {}) {
  const opening = nonNegativeInt(openingCashPiastres, 'رصيد بداية الوردية غير صالح.');
  const cashierName = cleanText(cashier, { max: 60 });
  return db.transaction('rw', [db.shifts, db.counters, db.auditLogs], async () => {
    if (await getOpenShift(db)) throw new Error('توجد وردية مفتوحة بالفعل. أغلقها أولاً.');
    const id = uuid();
    const number = await nextNumber(db, 'SHF', 'SHF', 5);
    await db.shifts.add({
      id, number, status: 'open', openedAt: nowIso(), closedAt: null,
      openingCashPiastres: opening, cashier: cashierName, note: cleanText(note),
    });
    await logAudit(db, { action: 'shift.opened', entityType: 'shift', entityId: id, details: { number, opening } });
    return { shiftId: id, number };
  });
}

// Cash the customer handed over. New sales store it; older ones only kept the net, so fall back
// to their cash payment rows.
function cashReceivedOf(sale) {
  if (Number.isInteger(sale.cashReceivedPiastres)) return sale.cashReceivedPiastres;
  return (sale.payments || []).filter((p) => p.method === 'cash').reduce((a, p) => a + (Number(p.amountPiastres) || 0), 0);
}

// Totals for the shift window (until = now for an open shift, closedAt for a closed one).
export async function getShiftTotals(db, shift, untilIso = null) {
  const until = untilIso || shift.closedAt || nowIso();
  const rows = await db.cashTransactions.where('createdAt').between(shift.openedAt, until, true, true).toArray();
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, { in: 0, out: 0 }]));
  const byType = {};
  for (const r of rows) {
    const m = byMethod[r.method] ? r.method : 'cash';
    byMethod[m][r.direction === 'in' ? 'in' : 'out'] += r.amountPiastres;
    const t = (byType[r.type] ||= { in: 0, out: 0 });
    t[r.direction === 'in' ? 'in' : 'out'] += r.amountPiastres;
  }
  const sales = (await db.sales.where('createdAt').between(shift.openedAt, until, true, true).toArray())
    .filter((s) => s.serial && s.status !== 'held');
  const expectedCashPiastres = (shift.openingCashPiastres || 0) + byMethod.cash.in - byMethod.cash.out;
  return {
    byMethod, byType,
    salesCount: sales.length,
    salesTotalPiastres: sales.reduce((a, s) => a + (s.originalTotalPiastres ?? s.totalPiastres ?? 0), 0),
    expensesPiastres: byType.expense?.out || 0,
    cashReceivedPiastres: sales.reduce((a, s) => a + cashReceivedOf(s), 0),
    changePiastres: sales.reduce((a, s) => a + (s.changePiastres || 0), 0),
    expectedCashPiastres,
  };
}

export async function closeShift(db, shiftId, { countedCashPiastres, note = null } = {}) {
  const counted = nonNegativeInt(countedCashPiastres, 'اكتب المبلغ المعدود في الدرج.');
  return db.transaction('rw', [db.shifts, db.cashTransactions, db.sales, db.auditLogs], async () => {
    const shift = await db.shifts.get(shiftId);
    if (!shift) throw new Error('الوردية غير موجودة.');
    if (shift.status !== 'open') throw new Error('الوردية مغلقة بالفعل.');
    const closedAt = nowIso();
    const totals = await getShiftTotals(db, shift, closedAt);
    const variance = counted - totals.expectedCashPiastres;
    await db.shifts.update(shiftId, {
      status: 'closed', closedAt, countedCashPiastres: counted,
      expectedCashPiastres: totals.expectedCashPiastres, variancePiastres: variance,
      salesCount: totals.salesCount, salesTotalPiastres: totals.salesTotalPiastres,
      closeNote: cleanText(note),
    });
    await logAudit(db, { action: 'shift.closed', entityType: 'shift', entityId: shiftId, details: { counted, expected: totals.expectedCashPiastres, variance } });
    return { expectedCashPiastres: totals.expectedCashPiastres, countedCashPiastres: counted, variancePiastres: variance };
  });
}

export async function listShifts(db, limit = 30) {
  return (await db.shifts.toArray()).sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, limit);
}
