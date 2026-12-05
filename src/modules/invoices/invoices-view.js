// AUTO PRO - invoices screen: list, detail, partial returns, cancellation with reason, print.
import { escapeHtml, formatMoney, formatDateTime, friendlyErrorMessage } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listInvoices, getSaleDetail, returnSaleItems, cancelSale } from '../pos/sales-service.js';
import { buildInvoiceHtml, printHtml } from './invoice-printer.js';
import { loadInvoiceForOutput, savePdf, sharePdf, printBluetooth } from './invoice-actions.js';
import { confirmModal } from '../../components/modals/confirm-modal.js';
import { showToast } from '../../components/notifications/toast.js';

const STATUS_LABEL = { posted: 'معتمدة', returned: 'مرتجعة بالكامل', cancelled: 'ملغاة' };

export async function renderInvoices(root, { db }) {
  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>الفواتير</h2></header>
      <ul class="list" id="inv-sales"></ul>
      <div id="inv-detail"></div>
    </section>`;
  const $ = (s) => root.querySelector(s);

  async function drawList() {
    const rows = (await listInvoices(db)).slice(0, 100);
    const customers = new Map((await db.customers.toArray()).map((c) => [c.id, c.name]));
    $('#inv-sales').innerHTML = rows.length ? rows.map((s) => `
      <li><button type="button" class="list-row list-button" data-open="${escapeHtml(s.id)}">
        <span><strong>${escapeHtml(s.serial)}</strong> <span class="muted small">${escapeHtml(formatDateTime(s.createdAt))}</span>
          <br /><span class="muted small">${escapeHtml(customers.get(s.customerId) || 'نقدي')} · ${escapeHtml(STATUS_LABEL[s.status] || s.status)}</span></span>
        <span class="small">${escapeHtml(formatMoney(s.totalPiastres))}</span>
      </button></li>`).join('') : '<li class="muted">لا توجد فواتير بعد</li>';
  }

  async function openDetail(id) {
    const d = await getSaleDetail(db, id);
    const customer = d.customerId ? await db.customers.get(d.customerId) : null;
    const canReturn = d.status === 'posted';
    $('#inv-detail').innerHTML = `
      <h3 class="section-title">فاتورة ${escapeHtml(d.serial)} · ${escapeHtml(STATUS_LABEL[d.status] || d.status)}</h3>
      <div class="inv-actions">
        <div class="row-2">
          <button type="button" class="btn btn-ghost" data-out="pdf">حفظ PDF</button>
          <button type="button" class="btn btn-ghost" data-out="share">مشاركة (واتساب)</button>
          <button type="button" class="btn btn-ghost" data-out="bt80">بلوتوث 80mm</button>
          <button type="button" class="btn btn-ghost" data-out="bt58">بلوتوث 58mm</button>
        </div>
        <button type="button" class="btn btn-ghost btn-block" data-print="a4">طباعة من المتصفح</button>
        <p class="muted small" id="out-status"></p>
      </div>
      <div class="form-card">
        <div class="muted small">${escapeHtml(formatDateTime(d.createdAt))} · ${escapeHtml(customer?.name || 'نقدي')}</div>
        <ul class="list">
          ${d.items.map((it) => `
            <li class="cart-row">
              <div class="cart-head"><strong>${escapeHtml(it.productName)}</strong><span class="small">${escapeHtml(formatMoney(it.lineTotalPiastres))}</span></div>
              <div class="muted small">${it.qty} × ${escapeHtml(formatMoney(it.unitPricePiastres))}${it.discountPiastres ? ` − خصم ${escapeHtml(formatMoney(it.discountPiastres))}` : ''} · مرتجع ${it.qtyReturned}</div>
              ${canReturn && it.qty - it.qtyReturned > 0 ? `
                <label class="mini"><span>كمية المرتجع (متاح ${it.qty - it.qtyReturned})</span>
                  <input data-ret="${escapeHtml(it.id)}" data-max="${it.qty - it.qtyReturned}" inputmode="numeric" value="0" /></label>` : ''}
            </li>`).join('')}
        </ul>
        <div class="totals-box">
          <div><span>الصافي</span><strong>${escapeHtml(formatMoney(d.totalPiastres))}</strong></div>
          <div><span>المدفوع</span><span>${escapeHtml(formatMoney(d.paidPiastres || 0))}</span></div>
          <div><span>المتبقي (آجل)</span><span>${escapeHtml(formatMoney(d.duePiastres || 0))}</span></div>
        </div>
        ${d.returns.length ? `<div class="muted small">المرتجعات: ${d.returns.map((r) => escapeHtml(formatMoney(r.amountPiastres))).join('، ')}</div>` : ''}
        ${d.status === 'cancelled' ? `<div class="banner banner-error">ملغاة: ${escapeHtml(d.cancelReason || '')}</div>` : ''}
        ${canReturn ? `
          <label class="field"><span>سبب المرتجع (اختياري)</span><input id="ret-reason" maxlength="120" /></label>
          <button type="button" class="btn btn-ghost btn-block" id="ret-go">تنفيذ المرتجع</button>
          <label class="field"><span>سبب الإلغاء الكامل (مطلوب للإلغاء)</span><input id="cancel-reason" maxlength="120" /></label>
          <button type="button" class="btn btn-danger btn-block" id="cancel-go">إلغاء الفاتورة بالكامل</button>` : ''}
      </div>`;

    $('#inv-detail').querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', async () => {
      const { detail, settings } = await loadInvoiceForOutput(db, id);
      printHtml(buildInvoiceHtml(detail, settings, b.dataset.print));
    }));
    const status = (t) => { const el = $('#out-status'); if (el) el.textContent = t; };
    $('#inv-detail').querySelectorAll('[data-out]').forEach((b) => b.addEventListener('click', async () => {
      const kind = b.dataset.out;
      b.disabled = true;
      status('جارٍ التجهيز...');
      try {
        const { detail, settings } = await loadInvoiceForOutput(db, id);
        if (kind === 'pdf') { status(`تم حفظ الملف: ${await savePdf(detail, settings)}`); }
        else if (kind === 'share') {
          const r = await sharePdf(detail, settings);
          status(r === 'shared' ? 'تمت المشاركة' : r === 'downloaded' ? 'المشاركة غير مدعومة هنا، تم حفظ الملف بدلاً منها' : '');
        } else {
          await printBluetooth(detail, settings, kind === 'bt58' ? '58' : '80');
          status('أُرسلت الفاتورة للطابعة. تحقق من الطابعة.');
          showToast('أُرسلت للطابعة', 'success');
        }
      } catch (err) {
        if (err?.name === 'NotFoundError' || err?.name === 'AbortError') status('تم إلغاء اختيار الجهاز');
        else { status(friendlyErrorMessage(err)); showToast(friendlyErrorMessage(err), 'error'); }
      } finally { b.disabled = false; }
    }));

    $('#ret-go')?.addEventListener('click', async () => {
      const items = [...$('#inv-detail').querySelectorAll('[data-ret]')].map((el) => ({
        saleItemId: el.dataset.ret, qty: Number(el.value || 0), max: Number(el.dataset.max),
      })).filter((x) => x.qty > 0);
      if (!items.length) { showToast('حدد كمية مرتجعة', 'error'); return; }
      const bad = items.find((x) => !Number.isInteger(x.qty) || x.qty > x.max);
      if (bad) { showToast('كمية المرتجع غير صالحة لأحد الأصناف', 'error'); return; }
      try {
        const r = await returnSaleItems(db, id, items.map(({ saleItemId, qty }) => ({ saleItemId, qty })), { reason: $('#ret-reason').value });
        showToast(`تم المرتجع: ${formatMoney(r.refund)}`, 'success');
        await drawList();
        await openDetail(id);
      } catch (err) { showToast(friendlyErrorMessage(err), 'error'); }
    });

    $('#cancel-go')?.addEventListener('click', async () => {
      const reason = $('#cancel-reason').value.trim();
      if (!reason) { showToast('اكتب سبب الإلغاء أولاً', 'error'); return; }
      const ok = await confirmModal({
        title: 'إلغاء الفاتورة',
        message: 'سيتم إرجاع كل الكميات للمخزون، وعكس المبالغ. الفاتورة ستبقى في السجل ولا تُحذف.',
        confirmText: 'إلغاء الفاتورة', danger: true,
      });
      if (!ok) return;
      try {
        await cancelSale(db, id, reason);
        showToast('تم إلغاء الفاتورة وعكس الحركات', 'success');
        await drawList();
        await openDetail(id);
      } catch (err) { showToast(friendlyErrorMessage(err), 'error'); }
    });

    // The output buttons sit at the top of the invoice, so bring the invoice into view as it opens.
    const box = $('#inv-detail');
    if (box && box.scrollIntoView) box.scrollIntoView({ block: 'start' });
  }

  $('#inv-sales').addEventListener('click', (e) => {
    const id = e.target.closest('[data-open]')?.dataset.open;
    if (id) openDetail(id);
  });

  await drawList();
}
