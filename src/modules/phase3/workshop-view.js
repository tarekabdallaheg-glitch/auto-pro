// AUTO PRO phase 3 - workshop work orders: parts from stock, labour, discount, closing to an invoice.
import { escapeHtml, formatDateTime } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listCustomers } from '../customers/parties-service.js';
import { listVehicles } from '../vehicles/vehicles-service.js';
import { listProducts } from '../inventory/products-service.js';
import { buildInvoiceHtml, printHtml } from '../invoices/invoice-printer.js';
import {
  WO_STATUS, createWorkOrder, addPart, removePart, addLabour, removeLabour,
  setWorkOrderDiscount, setWorkOrderStatus, getWorkOrderDetail, listWorkOrders, closeWorkOrder, cancelWorkOrder,
} from '../workshop/workshop-service.js';
import { METHOD_LABELS, METHODS } from './common.js';
import {
  page, table, cell, money, methodField, amountField, textField, askText,
  notifyOk, notifyError, piastresOrNull,
} from './ui.js';

const FILTERS = [['', 'الكل'], ['open', 'مفتوح'], ['in_progress', 'جاري التنفيذ'], ['ready', 'جاهز'], ['closed', 'مغلق'], ['cancelled', 'ملغي']];

export async function renderWorkshopOrders(root, { db }) {
  const state = { filter: '', selectedId: null, part: null };

  root.innerHTML = page('أوامر الشغل', `
    <div class="inline-form" id="wo-filters">
      ${FILTERS.map(([k, label]) => `<button type="button" class="btn btn-small ${k === state.filter ? 'btn-primary' : 'btn-ghost'}" data-filter="${k}">${label}</button>`).join('')}
    </div>
    <ul class="list" id="wo-list"></ul>
    <h3 class="section-title">أمر شغل جديد</h3>
    <div class="form-card">
      <label class="field"><span>العميل</span><select id="wo-customer"></select></label>
      <label class="field"><span>السيارة</span><select id="wo-vehicle"></select></label>
      ${textField('wo-complaint', 'شكوى العميل / المطلوب', '', 200)}
      <div class="row-2">
        <label class="field"><span>قراءة العداد (كم)</span><input id="wo-odometer" inputmode="numeric" /></label>
        ${textField('wo-mechanic', 'الفني (اختياري)', '', 60)}
      </div>
      <button type="button" class="btn btn-primary btn-block" id="wo-create">فتح أمر شغل</button>
    </div>
    <div id="wo-detail"></div>`);

  const $ = (sel) => root.querySelector(sel);

  async function drawCustomers() {
    const customers = await listCustomers(db);
    $('#wo-customer').innerHTML = `<option value="">اختر عميلاً</option>` + customers.map((c) =>
      `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    await drawVehicles();
  }

  async function drawVehicles() {
    const customerId = $('#wo-customer').value || null;
    const vehicles = await listVehicles(db, { customerId });
    $('#wo-vehicle').innerHTML = `<option value="">بدون سيارة</option>` + vehicles.map((v) =>
      `<option value="${escapeHtml(v.id)}">${escapeHtml(v.plate)}${v.brand ? ` - ${escapeHtml(v.brand)}` : ''}</option>`).join('');
  }

  async function drawList() {
    const rows = await listWorkOrders(db, { status: state.filter || null });
    $('#wo-list').innerHTML = rows.length
      ? rows.map((w) => `
        <li><button type="button" class="list-row list-button" data-wo="${escapeHtml(w.id)}">
          <span>${escapeHtml(w.number)} - ${escapeHtml(w.customerName || w.plate || 'بدون عميل')}
            <small class="muted">${escapeHtml(formatDateTime(w.receivedAt))}${w.plate ? ` · ${escapeHtml(w.plate)}` : ''}</small></span>
          <span class="badge">${escapeHtml(WO_STATUS[w.status] || w.status)}</span>
        </button></li>`).join('')
      : '<li class="muted small">لا توجد أوامر شغل.</li>';
  }

  async function drawDetail() {
    const box = $('#wo-detail');
    if (!state.selectedId) { box.innerHTML = ''; return; }
    const wo = await getWorkOrderDetail(db, state.selectedId);
    if (!wo) { box.innerHTML = ''; return; }
    const editable = ['open', 'in_progress', 'ready'].includes(wo.status);
    const t = wo.totals;

    box.innerHTML = `
      <h3 class="section-title">أمر ${escapeHtml(wo.number)} - ${escapeHtml(WO_STATUS[wo.status] || wo.status)}</h3>
      <p class="muted small">${escapeHtml(formatDateTime(wo.receivedAt))}${wo.customer ? ` · ${escapeHtml(wo.customer.name)}` : ''}${wo.vehicle ? ` · ${escapeHtml(wo.vehicle.plate)}` : ''}${wo.complaint ? ` · ${escapeHtml(wo.complaint)}` : ''}</p>
      ${editable ? `
        <div class="form-card">
          <h4 class="section-title">إضافة قطعة من المخزون</h4>
          <label class="field"><span>ابحث بالاسم أو الكود</span>
            <input id="wo-part-search" type="search" autocomplete="off" placeholder="اكتب للبحث" /></label>
          <ul class="list" id="wo-part-results"></ul>
          <div id="wo-part-picked"></div>
        </div>
        <div class="form-card">
          <h4 class="section-title">إضافة خدمة / مصنعية</h4>
          ${textField('wo-labour-desc', 'الوصف', 'مثال: تغيير زيت', 120)}
          ${amountField('wo-labour-price', 'السعر (ج.م)')}
          <button type="button" class="btn btn-ghost btn-block" id="wo-labour-add">إضافة الخدمة</button>
        </div>` : ''}
      <h3 class="section-title">القطع</h3>
      ${table(['الصنف', 'الكمية', 'السعر', 'الإجمالي', ''],
        wo.parts.map((p) => [
          cell(p.productName), cell(String(p.qty)), money(p.unitPricePiastres), money(p.lineTotalPiastres),
          editable ? `<button type="button" class="btn btn-small btn-danger" data-part-rm="${escapeHtml(p.id)}">حذف</button>` : '',
        ]), 'لم تُضف قطع بعد.')}
      <h3 class="section-title">الخدمات</h3>
      ${table(['الوصف', 'السعر', ''],
        wo.labour.map((l) => [
          cell(l.description), money(l.pricePiastres),
          editable ? `<button type="button" class="btn btn-small btn-danger" data-labour-rm="${escapeHtml(l.id)}">حذف</button>` : '',
        ]), 'لم تُضف خدمات بعد.')}
      <div class="totals-box">
        <div><span>القطع</span><span>${money(t.partsTotal)}</span></div>
        <div><span>الخدمات</span><span>${money(t.labourTotal)}</span></div>
        <div><span>الخصم</span><span>${money(t.discount)}</span></div>
        <div><span>الإجمالي</span><strong>${money(t.total)}</strong></div>
        ${wo.status === 'closed' ? `<div><span>المدفوع</span><span>${money(wo.paidPiastres)}</span></div>
        <div><span>الباقي آجل</span><span>${money(wo.duePiastres)}</span></div>` : ''}
      </div>
      ${editable ? `
        <div class="form-card">
          ${amountField('wo-discount', 'خصم على أمر الشغل (ج.م)')}
          <button type="button" class="btn btn-ghost btn-block" id="wo-discount-save">تطبيق الخصم</button>
        </div>
        <div class="form-card">
          <h4 class="section-title">الحالة</h4>
          <div class="inline-form">
            ${['open', 'in_progress', 'ready'].map((s) => `<button type="button" class="btn btn-small ${wo.status === s ? 'btn-primary' : 'btn-ghost'}" data-status="${s}">${escapeHtml(WO_STATUS[s])}</button>`).join('')}
          </div>
        </div>
        <div class="form-card">
          <h4 class="section-title">إغلاق وإصدار فاتورة</h4>
          <div class="pay-grid">
            ${METHODS.map((m) => `<label class="field"><span>${escapeHtml(METHOD_LABELS[m])} (ج.م)</span>
              <input inputmode="decimal" data-wo-pay="${m}" placeholder="0" /></label>`).join('')}
          </div>
          <div id="wo-pay-preview" class="totals-box"></div>
          <button type="button" class="btn btn-primary btn-block" id="wo-close">إغلاق وإصدار الفاتورة</button>
          <button type="button" class="btn btn-danger btn-block" id="wo-cancel">إلغاء أمر الشغل</button>
        </div>` : `
        <div class="form-card">
          <h4 class="section-title">طباعة</h4>
          <label class="field"><span>حجم الورق</span>
            <select id="wo-paper"><option value="a4">A4</option><option value="80">80mm</option><option value="58">58mm</option></select></label>
          <button type="button" class="btn btn-primary btn-block" id="wo-print">طباعة الفاتورة</button>
          <p class="muted small">تفتح نافذة الطباعة، ومنها يمكن الحفظ PDF.</p>
        </div>`}`;

    // ---- part search ----
    const search = box.querySelector('#wo-part-search');
    if (search) {
      let timer = null;
      search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const q = search.value.trim();
          const results = box.querySelector('#wo-part-results');
          if (!q) { results.innerHTML = ''; return; }
          const rows = await listProducts(db, q, { limit: 8, activeOnly: true });
          results.innerHTML = rows.length
            ? rows.map((p) => `<li><button type="button" class="list-row list-button" data-pick="${escapeHtml(p.id)}">
                <span>${escapeHtml(p.name)}</span><span class="small muted">${escapeHtml(p.code)} · ${money(p.priceSalePiastres)} · متاح ${p.onHand}</span>
              </button></li>`).join('')
            : '<li class="muted small">لا توجد نتائج</li>';
        }, 150);
      });

      box.querySelector('#wo-part-results').addEventListener('click', async (e) => {
        const id = e.target.closest('[data-pick]')?.dataset.pick;
        if (!id) return;
        const product = await db.products.get(id);
        state.part = { id, name: product.name, price: product.priceSalePiastres };
        box.querySelector('#wo-part-picked').innerHTML = `
          <div class="banner banner-ok">
            <strong>${escapeHtml(product.name)}</strong>
            <div class="row-2">
              <label class="mini"><span>الكمية</span><input id="wo-part-qty" inputmode="numeric" value="1" /></label>
              <label class="mini"><span>السعر</span><input id="wo-part-price" inputmode="decimal" value="${(product.priceSalePiastres / 100).toFixed(2)}" /></label>
            </div>
            <button type="button" class="btn btn-small btn-primary" id="wo-part-add">إضافة للامر</button>
          </div>`;
        box.querySelector('#wo-part-add').addEventListener('click', async () => {
          const qty = Number(box.querySelector('#wo-part-qty').value);
          const price = piastresOrNull(box.querySelector('#wo-part-price').value);
          if (!Number.isInteger(qty) || qty <= 0) { notifyError('الكمية غير صالحة.'); return; }
          if (price === null) { notifyError('السعر غير صالح.'); return; }
          try {
            await addPart(db, wo.id, { productId: state.part.id, qty, unitPricePiastres: price });
            notifyOk('تمت إضافة القطعة');
            await drawDetail();
          } catch (err) { notifyError(err); }
        });
      });

      box.querySelector('#wo-labour-add').addEventListener('click', async () => {
        const price = piastresOrNull(box.querySelector('#wo-labour-price').value);
        if (price === null) { notifyError('السعر غير صالح.'); return; }
        try {
          await addLabour(db, wo.id, { description: box.querySelector('#wo-labour-desc').value, pricePiastres: price });
          notifyOk('تمت إضافة الخدمة');
          await drawDetail();
        } catch (err) { notifyError(err); }
      });

      box.querySelector('#wo-discount').value = (t.discount / 100).toFixed(2);
      box.querySelector('#wo-discount-save').addEventListener('click', async () => {
        const d = piastresOrNull(box.querySelector('#wo-discount').value);
        if (d === null) { notifyError('الخصم غير صالح.'); return; }
        try {
          await setWorkOrderDiscount(db, wo.id, d);
          notifyOk('تم تطبيق الخصم');
          await drawDetail();
          await drawList();
        } catch (err) { notifyError(err); }
      });

      // live remaining on the close form
      const preview = box.querySelector('#wo-pay-preview');
      const inputs = [...box.querySelectorAll('[data-wo-pay]')];
      const renderPreview = () => {
        const paid = inputs.reduce((a, el) => a + (piastresOrNull(el.value) || 0), 0);
        const due = t.total - paid;
        preview.innerHTML = `
          <div><span>الإجمالي</span><strong>${money(t.total)}</strong></div>
          <div><span>المدفوع</span><span>${money(paid)}</span></div>
          <div><span>${due >= 0 ? 'الباقي' : 'زيادة'}</span><span>${money(Math.abs(due))}</span></div>
          ${due > 0 ? `<p class="muted small">الباقي يُسجَّل آجلاً على العميل.</p>` : ''}`;
      };
      inputs.forEach((el) => el.addEventListener('input', renderPreview));
      renderPreview();

      box.querySelector('#wo-close').addEventListener('click', async () => {
        const payments = METHODS
          .map((m) => ({ method: m, amountPiastres: piastresOrNull(box.querySelector(`[data-wo-pay="${m}"]`).value) || 0 }))
          .filter((p) => p.amountPiastres > 0);
        try {
          const res = await closeWorkOrder(db, wo.id, { payments });
          notifyOk(`تم الإغلاق - فاتورة ${res.invoiceNumber}`);
          await drawDetail();
          await drawList();
        } catch (err) { notifyError(err); }
      });

      box.querySelector('#wo-cancel').addEventListener('click', async () => {
        const reason = await askText({ title: 'إلغاء أمر الشغل', label: 'سبب الإلغاء', confirmText: 'إلغاء الأمر' });
        if (!reason) return;
        try {
          await cancelWorkOrder(db, wo.id, reason);
          notifyOk('تم إلغاء أمر الشغل وإرجاع القطع للمخزون');
          await drawDetail();
          await drawList();
        } catch (err) { notifyError(err); }
      });
    }

    // ---- print (closed orders) ----
    const printBtn = box.querySelector('#wo-print');
    if (printBtn) {
      printBtn.addEventListener('click', async () => {
        const settings = await getAllSettings(db);
        const items = [
          ...wo.parts.map((p) => ({
            productName: p.productName, productCode: p.productCode, qty: p.qty,
            unitPricePiastres: p.unitPricePiastres, lineTotalPiastres: p.lineTotalPiastres,
          })),
          ...wo.labour.map((l) => ({
            productName: l.description, productCode: 'خدمة', qty: 1,
            unitPricePiastres: l.pricePiastres, lineTotalPiastres: l.pricePiastres,
          })),
        ];
        const doc = {
          serial: wo.invoiceNumber || wo.number,
          createdAt: wo.closedAt || wo.receivedAt,
          customerName: wo.customer?.name || wo.vehicle?.plate || null,
          items,
          totalPiastres: wo.totalPiastres ?? t.total,
          paidPiastres: wo.paidPiastres || 0,
          duePiastres: wo.duePiastres || 0,
          payments: wo.payments || [],
          status: wo.status,
        };
        printHtml(buildInvoiceHtml(doc, settings, box.querySelector('#wo-paper').value));
      });
    }

    // ---- removals and status ----
    box.querySelectorAll('[data-part-rm]').forEach((btn) => btn.addEventListener('click', async (e) => {
      try {
        await removePart(db, e.target.dataset.partRm);
        notifyOk('تم حذف القطعة وإرجاعها للمخزون');
        await drawDetail();
      } catch (err) { notifyError(err); }
    }));
    box.querySelectorAll('[data-labour-rm]').forEach((btn) => btn.addEventListener('click', async (e) => {
      try {
        await removeLabour(db, e.target.dataset.labourRm);
        notifyOk('تم حذف الخدمة');
        await drawDetail();
      } catch (err) { notifyError(err); }
    }));
    box.querySelectorAll('[data-status]').forEach((btn) => btn.addEventListener('click', async (e) => {
      try {
        await setWorkOrderStatus(db, wo.id, e.target.dataset.status);
        await drawDetail();
        await drawList();
      } catch (err) { notifyError(err); }
    }));
  }

  $('#wo-filters').addEventListener('click', async (e) => {
    const f = e.target.closest('[data-filter]')?.dataset.filter;
    if (f === undefined) return;
    state.filter = f;
    root.querySelectorAll('[data-filter]').forEach((b) => {
      b.className = `btn btn-small ${b.dataset.filter === state.filter ? 'btn-primary' : 'btn-ghost'}`;
    });
    await drawList();
  });

  $('#wo-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-wo]')?.dataset.wo;
    if (!id) return;
    state.selectedId = id;
    await drawDetail();
  });

  $('#wo-customer').addEventListener('change', drawVehicles);

  $('#wo-create').addEventListener('click', async () => {
    try {
      const res = await createWorkOrder(db, {
        customerId: $('#wo-customer').value || null,
        vehicleId: $('#wo-vehicle').value || null,
        complaint: $('#wo-complaint').value,
        odometer: $('#wo-odometer').value === '' ? null : Number($('#wo-odometer').value),
        mechanic: $('#wo-mechanic').value,
      });
      notifyOk(`تم فتح أمر الشغل ${res.number}`);
      state.selectedId = res.workOrderId;
      $('#wo-complaint').value = '';
      $('#wo-odometer').value = '';
      await drawList();
      await drawDetail();
    } catch (err) { notifyError(err); }
  });

  await drawCustomers();
  await drawList();
}
