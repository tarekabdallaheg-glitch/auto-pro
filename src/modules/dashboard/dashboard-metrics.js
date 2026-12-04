// Dashboard metrics. Every number is computed from the database at render time.
// Nothing here is a placeholder or sample value. Tables that belong to later phases
// are empty in Phase 1, so their metrics show 0 until those modules record data.
import { getSetting } from '../../core/settings.js';
import { startOfTodayIso, endOfTodayIso } from '../../core/utilities.js';

const CLOSED_WORK_ORDER_STATUSES = ['delivered', 'cancelled'];

export async function computeDashboardMetrics(db, now = new Date()) {
  const from = startOfTodayIso(now);
  const to = endOfTodayIso(now);

  // Sales of today (only posted invoices count).
  const todaysSales = await db.sales
    .where('createdAt').between(from, to, true, true)
    .filter((s) => s.status === 'posted')
    .toArray();
  const salesTotal = sum(todaysSales, 'totalPiastres');
  const salesCount = todaysSales.length;

  // Maintenance revenue of today (service charges recorded on work orders).
  const todaysServices = await db.services
    .where('createdAt').between(from, to, true, true)
    .toArray();
  const maintenanceRevenue = sum(todaysServices, 'chargePiastres');

  // Invoices issued today (all invoice types).
  const invoicesToday = await db.invoices
    .where('createdAt').between(from, to, true, true)
    .count();

  // Expenses of today.
  const todaysExpenses = await db.expenses
    .where('expenseDate').between(from, to, true, true)
    .toArray();
  const expensesTotal = sum(todaysExpenses, 'amountPiastres');

  // Gross profit of today's sales (sales total minus recorded cost of goods sold).
  const grossProfit = sum(todaysSales, 'grossProfitPiastres');
  const netProfit = grossProfit - expensesTotal;

  // Cash box: opening balance plus all cash in, minus all cash out.
  const opening = Number(await getSetting(db, 'openingCashPiastres')) || 0;
  const cashRows = await db.cashTransactions.toArray();
  let cashBalance = opening;
  for (const row of cashRows) {
    const amount = Number(row.amountPiastres) || 0;
    cashBalance += row.direction === 'out' ? -amount : amount;
  }

  // Open work orders (not delivered, not cancelled).
  const workOrders = await db.workOrders.toArray();
  const openWorkOrders = workOrders.filter((w) => !CLOSED_WORK_ORDER_STATUSES.includes(w.status)).length;

  // Low stock: products whose total on-hand quantity is at or below their minimum.
  const products = await db.products.toArray();
  const stockRows = await db.stock.toArray();
  const onHandByProduct = new Map();
  for (const row of stockRows) {
    onHandByProduct.set(row.productId, (onHandByProduct.get(row.productId) || 0) + (Number(row.quantity) || 0));
  }
  const lowStockItems = products.filter((p) => {
    if (p.status && p.status !== 'active') return false;
    const minimum = Number(p.minStock) || 0;
    return minimum > 0 && (onHandByProduct.get(p.id) || 0) <= minimum;
  }).length;

  // Receivables: sum of positive customer balances (amounts owed to the shop).
  const customers = await db.customers.toArray();
  const receivables = customers.reduce((acc, c) => acc + Math.max(0, Number(c.balancePiastres) || 0), 0);

  return {
    salesTotal,
    salesCount,
    maintenanceRevenue,
    invoicesToday,
    expensesTotal,
    netProfit,
    cashBalance,
    openWorkOrders,
    lowStockItems,
    receivables,
  };
}

function sum(rows, field) {
  return rows.reduce((acc, row) => acc + (Number(row[field]) || 0), 0);
}
