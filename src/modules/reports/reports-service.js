// AUTO PRO phase 3 - reports. Read-only: nothing here writes to the database.
import { getSetting } from '../../core/settings.js';
import { inRange, localDay, METHODS } from '../phase3/common.js';
import { getOnHandMap } from '../inventory/stock-service.js';

// Profit and loss for a period (range = { from, to } ISO strings, or null for all time).
export async function getSummary(db, range = null) {
  const sales = (await db.sales.toArray()).filter((s) => s.serial && s.status !== 'held' && inRange(s.createdAt, range));
  const salesNet = sales.reduce((a, s) => a + (s.totalPiastres || 0), 0);
  const salesCogs = sales.reduce((a, s) => a + (s.cogsPiastres || 0), 0);
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, 0]));
  for (const s of sales) for (const p of s.payments || []) if (byMethod[p.method] !== undefined) byMethod[p.method] += p.amountPiastres;

  const orders = (await db.workOrders.toArray()).filter((w) => w.status === 'closed' && inRange(w.closedAt, range));
  const wsRevenue = orders.reduce((a, w) => a + (w.totalPiastres || 0), 0);
  const wsCogs = orders.reduce((a, w) => a + (w.cogsPiastres || 0), 0);

  const expenses = (await db.expenses.toArray()).filter((e) => e.status === 'active' && inRange(e.expenseDate, range));
  const expenseTotal = expenses.reduce((a, e) => a + e.amountPiastres, 0);
  const expenseByCategory = {};
  for (const e of expenses) expenseByCategory[e.category] = (expenseByCategory[e.category] || 0) + e.amountPiastres;

  const salesProfit = salesNet - salesCogs;
  const workshopProfit = wsRevenue - wsCogs;
  return {
    sales: {
      count: sales.filter((s) => s.status === 'posted').length,
      netPiastres: salesNet, cogsPiastres: salesCogs, grossProfitPiastres: salesProfit,
      returnedPiastres: sales.reduce((a, s) => a + (s.returnedPiastres || 0), 0), byMethod,
    },
    workshop: { count: orders.length, revenuePiastres: wsRevenue, cogsPiastres: wsCogs, grossProfitPiastres: workshopProfit },
    expenses: { totalPiastres: expenseTotal, byCategory: expenseByCategory },
    revenuePiastres: salesNet + wsRevenue,
    grossProfitPiastres: salesProfit + workshopProfit,
    netProfitPiastres: salesProfit + workshopProfit - expenseTotal,
  };
}

export async function getTopProducts(db, range = null, limit = 10) {
  const saleIds = new Set((await db.sales.toArray()).filter((s) => s.serial && s.status !== 'held' && inRange(s.createdAt, range)).map((s) => s.id));
  const agg = new Map();
  for (const it of await db.saleItems.toArray()) {
    if (!saleIds.has(it.saleId)) continue;
    const qty = it.qty - (it.qtyReturned || 0);
    if (qty <= 0) continue;
    const revenue = it.lineTotalPiastres - (it.returnedPiastres || 0);
    const row = agg.get(it.productId) || { productId: it.productId, name: it.productName, qty: 0, revenuePiastres: 0 };
    row.qty += qty; row.revenuePiastres += revenue;
    agg.set(it.productId, row);
  }
  return [...agg.values()].sort((a, b) => b.revenuePiastres - a.revenuePiastres).slice(0, limit);
}

export async function getDailySales(db, range = null) {
  const days = new Map();
  for (const s of await db.sales.toArray()) {
    if (!s.serial || s.status === 'held' || !inRange(s.createdAt, range)) continue;
    const d = localDay(s.createdAt);
    const row = days.get(d) || { date: d, count: 0, totalPiastres: 0 };
    row.count += 1; row.totalPiastres += s.totalPiastres || 0;
    days.set(d, row);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Stock value at average cost, and items at or below their minimum.
export async function getInventoryReport(db) {
  const onHand = await getOnHandMap(db);
  const products = (await db.products.toArray()).filter((p) => p.status === 'active');
  let valuation = 0;
  const low = [];
  for (const p of products) {
    const q = onHand.get(p.id) || 0;
    valuation += Math.max(0, q) * (p.avgCostPiastres || 0);
    if (q <= (p.minStock || 0) && (p.minStock || 0) > 0) low.push({ id: p.id, code: p.code, name: p.name, onHand: q, minStock: p.minStock });
  }
  return { valuationPiastres: valuation, productCount: products.length, low: low.sort((a, b) => a.onHand - b.onHand) };
}

export async function getAccountsReport(db) {
  const customers = (await db.customers.toArray()).filter((c) => (c.balancePiastres || 0) > 0);
  const suppliers = (await db.suppliers.toArray()).filter((s) => (s.balancePiastres || 0) > 0);
  const opening = Number(await getSetting(db, 'openingCashPiastres')) || 0;
  return {
    receivablesPiastres: customers.reduce((a, c) => a + c.balancePiastres, 0),
    payablesPiastres: suppliers.reduce((a, s) => a + s.balancePiastres, 0),
    debtors: customers.sort((a, b) => b.balancePiastres - a.balancePiastres).slice(0, 10),
    creditors: suppliers.sort((a, b) => b.balancePiastres - a.balancePiastres).slice(0, 10),
    openingCashPiastres: opening,
  };
}
