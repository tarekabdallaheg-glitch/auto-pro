// Demo data for the screen tests. Small, fixed, and every number is checkable by hand.
const iso = (now, minutes) => new Date(now.getTime() - minutes * 60000).toISOString();

export async function seed(db, now = new Date()) {
  await db.categories.bulkAdd([
    { id: 'cat1', name: 'فلاتر', createdAt: iso(now, 8000) },
    { id: 'cat2', name: 'زيوت', createdAt: iso(now, 8000) },
    { id: 'cat3', name: 'فرامل', createdAt: iso(now, 8000) },
    { id: 'cat4', name: 'كهرباء', createdAt: iso(now, 8000) },
    { id: 'cat5', name: 'إكسسوارات', createdAt: iso(now, 8000) },
    { id: 'cat6', name: 'ميكانيكا', createdAt: iso(now, 8000) },
  ]);
  await db.products.bulkAdd([
    { id: 'p1', code: 'FLT-001', name: 'فلتر زيت تويوتا', barcode: '100001', status: 'active', categoryId: 'cat1', priceSalePiastres: 25000, avgCostPiastres: 18000, minStock: 3, unit: 'قطعة' },
    { id: 'p2', code: 'OIL-010', name: 'زيت موتور 5W30', barcode: '100002', status: 'active', categoryId: 'cat2', priceSalePiastres: 45000, avgCostPiastres: 32000, minStock: 5, unit: 'لتر' },
    { id: 'p3', code: 'BRK-200', name: 'تيل فرامل أمامي', barcode: '100003', status: 'active', categoryId: 'cat3', priceSalePiastres: 62000, avgCostPiastres: 45000, minStock: 2, unit: 'طقم' },
    { id: 'p4', code: 'AIR-020', name: 'فلتر هواء تويوتا', barcode: '100004', status: 'active', categoryId: 'cat1', priceSalePiastres: 32000, avgCostPiastres: 22000, minStock: 2, unit: 'قطعة' },
    { id: 'p5', code: 'SPK-300', name: 'بوجيهات إيريديوم', barcode: '100005', status: 'active', categoryId: 'cat4', priceSalePiastres: 18000, avgCostPiastres: 12000, minStock: 4, unit: 'طقم' },
    { id: 'p6', code: 'BAT-070', name: 'بطارية 70 أمبير', barcode: '100006', status: 'active', categoryId: 'cat4', priceSalePiastres: 380000, avgCostPiastres: 300000, minStock: 1, unit: 'قطعة' },
    { id: 'p7', code: 'WPR-240', name: 'مساحة زجاج 24 بوصة', barcode: '100007', status: 'active', categoryId: 'cat5', priceSalePiastres: 15000, avgCostPiastres: 9000, minStock: 4, unit: 'قطعة' },
    { id: 'p8', code: 'CLT-400', name: 'طقم دبرياج كامل', barcode: '100008', status: 'active', categoryId: 'cat6', priceSalePiastres: 145000, avgCostPiastres: 110000, minStock: 1, unit: 'طقم' },
    { id: 'p9', code: 'BLT-500', name: 'سير كاتينة', barcode: '100009', status: 'active', categoryId: 'cat6', priceSalePiastres: 95000, avgCostPiastres: 70000, minStock: 2, unit: 'قطعة' },
  ]);
  await db.stock.bulkAdd([
    { id: 'st1', productId: 'p1', warehouseId: 'warehouse-main', quantity: 8 },
    { id: 'st2', productId: 'p2', warehouseId: 'warehouse-main', quantity: 2 },
    { id: 'st3', productId: 'p3', warehouseId: 'warehouse-main', quantity: 4 },
    { id: 'st4', productId: 'p4', warehouseId: 'warehouse-main', quantity: 6 },
    { id: 'st5', productId: 'p5', warehouseId: 'warehouse-main', quantity: 10 },
    { id: 'st6', productId: 'p6', warehouseId: 'warehouse-main', quantity: 2 },
    { id: 'st7', productId: 'p7', warehouseId: 'warehouse-main', quantity: 12 },
    { id: 'st8', productId: 'p8', warehouseId: 'warehouse-main', quantity: 1 },
    { id: 'st9', productId: 'p9', warehouseId: 'warehouse-main', quantity: 3 },
  ]);
  await db.customers.bulkAdd([
    { id: 'c1', name: 'أحمد سيد', phone: '01000000001', balancePiastres: 17500, createdAt: iso(now, 6000) },
    { id: 'c2', name: 'محمود عبد الله', phone: '01000000002', balancePiastres: 0, createdAt: iso(now, 5000) },
  ]);
  await db.suppliers.bulkAdd([
    { id: 'sup1', name: 'شركة النور لقطع الغيار', phone: '01100000001', balancePiastres: 250000, createdAt: iso(now, 7000) },
  ]);
  await db.purchases.bulkAdd([
    { id: 'pu1', number: 'PUR-000001', supplierId: 'sup1', status: 'posted', totalPiastres: 850000, paidPiastres: 600000, duePiastres: 250000, createdAt: iso(now, 4000) },
  ]);
  await db.purchaseItems.bulkAdd([
    { id: 'pui1', purchaseId: 'pu1', productId: 'p1', productName: 'فلتر زيت تويوتا', qty: 10, qtyReturned: 0, lineTotalPiastres: 180000, returnedPiastres: 0 },
    { id: 'pui2', purchaseId: 'pu1', productId: 'p2', productName: 'زيت موتور 5W30', qty: 20, qtyReturned: 0, lineTotalPiastres: 640000, returnedPiastres: 0 },
  ]);
  await db.sales.bulkAdd([
    { id: 'sa1', serial: 'INV-000001', customerId: 'c1', status: 'posted', totalPiastres: 70000, paidPiastres: 52500, duePiastres: 17500, cogsPiastres: 50000, returnedPiastres: 0, payments: [{ method: 'cash', amountPiastres: 52500 }], createdAt: iso(now, 120) },
    { id: 'sa2', serial: 'INV-000002', customerId: null, status: 'posted', totalPiastres: 45000, paidPiastres: 45000, duePiastres: 0, cogsPiastres: 32000, returnedPiastres: 0, payments: [{ method: 'card', amountPiastres: 45000 }], createdAt: iso(now, 60) },
  ]);
  await db.saleItems.bulkAdd([
    { id: 'si1', saleId: 'sa1', productId: 'p1', productName: 'فلتر زيت تويوتا', qty: 1, qtyReturned: 0, unitPricePiastres: 25000, lineTotalPiastres: 25000, returnedPiastres: 0 },
    { id: 'si2', saleId: 'sa1', productId: 'p2', productName: 'زيت موتور 5W30', qty: 1, qtyReturned: 0, unitPricePiastres: 45000, lineTotalPiastres: 45000, returnedPiastres: 0 },
    { id: 'si3', saleId: 'sa2', productId: 'p2', productName: 'زيت موتور 5W30', qty: 1, qtyReturned: 0, unitPricePiastres: 45000, lineTotalPiastres: 45000, returnedPiastres: 0 },
  ]);
  await db.cashTransactions.bulkAdd([
    { id: 't1', type: 'sale', direction: 'in', amountPiastres: 52500, method: 'cash', refType: 'sale', refId: 'sa1', description: 'فاتورة INV-000001', createdAt: iso(now, 120) },
    { id: 't2', type: 'sale', direction: 'in', amountPiastres: 45000, method: 'card', refType: 'sale', refId: 'sa2', description: 'فاتورة INV-000002', createdAt: iso(now, 60) },
    { id: 't3', type: 'expense', direction: 'out', amountPiastres: 15000, method: 'cash', refType: 'expense', refId: 'e1', description: 'مصروف: كهرباء', createdAt: iso(now, 90) },
  ]);
  await db.expenses.bulkAdd([
    { id: 'e1', category: 'electricity', amountPiastres: 15000, method: 'cash', note: 'فاتورة الشهر', expenseDate: iso(now, 90), status: 'active', createdAt: iso(now, 90) },
  ]);
  await db.shifts.bulkAdd([
    { id: 'sh1', number: 'SHF-00001', status: 'open', openedAt: iso(now, 180), closedAt: null, openingCashPiastres: 50000, cashier: 'محمد', note: null },
  ]);
  await db.vehicles.bulkAdd([
    { id: 'v1', customerId: 'c1', plate: '1234 أ ب ج', brand: 'تويوتا', model: 'كورولا', year: 2018, color: 'فضي', odometer: 142000, chassis: 'JTDBR32E500123456', note: null, createdAt: iso(now, 4000) },
  ]);
  await db.workOrders.bulkAdd([
    { id: 'w1', number: 'WO-000001', customerId: 'c1', vehicleId: 'v1', status: 'closed', complaint: 'صوت في الفرامل', mechanic: 'سيد', odometer: 142000, discountPiastres: 2000, receivedAt: iso(now, 600), closedAt: iso(now, 300), invoiceNumber: 'INV-000003', payments: [{ method: 'cash', amountPiastres: 80000 }], totalPiastres: 103000, partsTotalPiastres: 62000, labourTotalPiastres: 43000, paidPiastres: 80000, duePiastres: 23000, cogsPiastres: 45000, grossProfitPiastres: 58000 },
    { id: 'w2', number: 'WO-000002', customerId: 'c2', vehicleId: null, status: 'in_progress', complaint: 'صيانة دورية', mechanic: 'سيد', odometer: null, discountPiastres: 0, receivedAt: iso(now, 45) },
  ]);
  await db.workOrderItems.bulkAdd([
    { id: 'wi1', workOrderId: 'w1', productId: 'p3', productCode: 'BRK-200', productName: 'تيل فرامل أمامي', qty: 1, unitPricePiastres: 62000, discountPiastres: 0, lineTotalPiastres: 62000, unitCostPiastres: 45000, createdAt: iso(now, 600) },
    { id: 'wi2', workOrderId: 'w2', productId: 'p2', productCode: 'OIL-010', productName: 'زيت موتور 5W30', qty: 1, unitPricePiastres: 45000, discountPiastres: 0, lineTotalPiastres: 45000, unitCostPiastres: 32000, createdAt: iso(now, 45) },
  ]);
  await db.services.bulkAdd([
    { id: 'sv1', workOrderId: 'w1', description: 'تغيير تيل فرامل', pricePiastres: 43000, createdAt: iso(now, 600) },
  ]);
}
