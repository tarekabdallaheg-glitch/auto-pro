// AUTO PRO - inventory screen: product list with stock, new/edit product, stock count.
import { escapeHtml, formatMoney, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { listProducts, createProduct, updateProduct, getProductDetail, adjustStockToCount } from './products-service.js';
import { showToast } from '../../components/notifications/toast.js';

const emptyForm = {
  name: '', partNumber: '', barcode: '', categoryName: '', brandName: '', price: '', cost: '', minStock: '0',
  location: '', status: 'active', description: '', compat: '',
};

export async function renderInventory(root, { db }) {
  let filter = '';
  let lowOnly = false;

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>المخزون</h2></header>
      <div class="row-2">
        <input id="inv-search" type="search" placeholder="بحث بالاسم أو الكود أو رقم القطعة أو الباركود" />
        <button type="button" class="btn btn-primary" id="inv-new">+ صنف جديد</button>
      </div>
      <label class="switch-row small"><span>الأصناف منخفضة المخزون فقط</span>
        <input type="checkbox" id="inv-low" /></label>
      <ul class="list" id="inv-list"></ul>
      <div id="inv-form-box"></div>
    </section>`;

  const $ = (s) => root.querySelector(s);

  async function drawList() {
    let rows = await listProducts(db, filter, { limit: 300 });
    if (lowOnly) rows = rows.filter((p) => p.minStock > 0 && p.onHand <= p.minStock);
    $('#inv-list').innerHTML = rows.length
      ? rows.map((p) => `
        <li><button type="button" class="list-row list-button" data-edit="${escapeHtml(p.id)}">
          <span><strong>${escapeHtml(p.name)}</strong>
            <span class="muted small"> ${escapeHtml(p.code)}${p.partNumber ? ' · ' + escapeHtml(p.partNumber) : ''}</span></span>
          <span class="small">
            ${escapeHtml(formatMoney(p.priceSalePiastres))}
            · <span class="${p.minStock > 0 && p.onHand <= p.minStock ? 'error-text' : ''}">مخزون ${p.onHand}</span>
            ${(p.avgCostPiastres || 0) > 0 ? ` · <span class="muted">شراء ${escapeHtml(formatMoney(p.avgCostPiastres))} · ربح ${escapeHtml(formatMoney(p.priceSalePiastres - p.avgCostPiastres))}</span>` : ''}
            ${p.status === 'inactive' ? ' · موقوف' : ''}
          </span>
        </button></li>`).join('')
      : '<li class="muted">لا توجد أصناف مطابقة. أضف صنفاً جديداً.</li>';
  }

  async function openForm(id = null) {
    const box = $('#inv-form-box');
    let f = { ...emptyForm };
    let detail = null;
    if (id) {
      detail = await getProductDetail(db, id);
      f = {
        name: detail.name, partNumber: detail.partNumber || '', barcode: detail.barcode || '',
        categoryName: detail.categoryId ? (await db.categories.get(detail.categoryId))?.name || '' : '',
        brandName: detail.brandId ? (await db.brands.get(detail.brandId))?.name || '' : '',
        price: (detail.priceSalePiastres / 100).toFixed(2),
        cost: ((detail.avgCostPiastres || 0) / 100).toFixed(2), minStock: String(detail.minStock || 0),
        location: detail.location || '', status: detail.status, description: detail.description || '',
        compat: detail.compatibility.map((c) => [c.brand, c.model, c.year, c.engineType].filter(Boolean).join(' - ')).join('\n'),
      };
    }
    const compat = f.compat ? f.compat.split('\n').filter(Boolean).map((line) => {
      const [brand = '', model = '', year = '', engineType = ''] = line.split(' - ').map((x) => x.trim());
      return { brand, model, year, engineType };
    }) : [];

    box.innerHTML = `
      <h3 class="section-title">${id ? 'تعديل الصنف ' + escapeHtml(detail.code) : 'صنف جديد'}</h3>
      <form class="form-card" id="inv-form" novalidate>
        <label class="field"><span>اسم القطعة *</span><input name="name" value="${escapeHtml(f.name)}" maxlength="120" required /></label>
        <div class="row-2">
          <label class="field"><span>رقم القطعة (Part No.)</span><input name="partNumber" value="${escapeHtml(f.partNumber)}" maxlength="60" /></label>
          <label class="field"><span>الباركود</span><input name="barcode" value="${escapeHtml(f.barcode)}" inputmode="numeric" maxlength="60" /></label>
        </div>
        <div class="row-2">
          <label class="field"><span>التصنيف</span><input name="categoryName" value="${escapeHtml(f.categoryName)}" maxlength="60" /></label>
          <label class="field"><span>الشركة المصنعة</span><input name="brandName" value="${escapeHtml(f.brandName)}" maxlength="60" /></label>
        </div>
        <div class="row-2">
          <label class="field"><span>سعر البيع (ج.م) *</span><input name="price" value="${escapeHtml(f.price)}" inputmode="decimal" /></label>
          <label class="field"><span>الحد الأدنى للمخزون</span><input name="minStock" value="${escapeHtml(f.minStock)}" inputmode="numeric" /></label>
        </div>
        <label class="field"><span>سعر الشراء (ج.م)</span><input name="cost" value="${escapeHtml(f.cost)}" inputmode="decimal" /></label>
        <p class="muted small" id="inv-cost-note">سعر الشراء اللي تكتبه هنا هو اللي بيتحسب عليه الربح. أول ما تعمل فاتورة شراء للصنف، البرنامج بيحسب المتوسط من الفواتير ويستخدمه بدل الرقم اليدوي.</p>
        <div class="row-2">
          <label class="field"><span>موقع التخزين</span><input name="location" value="${escapeHtml(f.location)}" maxlength="60" /></label>
          <label class="field"><span>الحالة</span>
            <select name="status">
              <option value="active" ${f.status === 'active' ? 'selected' : ''}>نشط</option>
              <option value="inactive" ${f.status === 'inactive' ? 'selected' : ''}>موقوف</option>
            </select></label>
        </div>
        <label class="field"><span>وصف القطعة</span><textarea name="description" rows="2" maxlength="300">${escapeHtml(f.description)}</textarea></label>
        <label class="field"><span>التوافق مع السيارات (سطر لكل موديل: ماركة - موديل - سنة - نوع المحرك)</span>
          <textarea name="compat" rows="3" maxlength="800">${escapeHtml(f.compat)}</textarea></label>
        ${id ? `
          <div class="muted small">متوسط التكلفة: ${escapeHtml(formatMoney(detail.avgCostPiastres || 0))} · آخر شراء: ${escapeHtml(formatMoney(detail.lastPurchaseCostPiastres || 0))} · المخزون الحالي: ${detail.onHand}</div>
          <div class="row-2">
            <label class="field"><span>الجرد الفعلي (كمية)</span><input name="counted" inputmode="numeric" placeholder="${detail.onHand}" /></label>
            <label class="field"><span>ملاحظة الجرد</span><input name="countNote" maxlength="120" value="جرد" /></label>
          </div>
          <button type="button" class="btn btn-ghost btn-block" id="inv-count">تسوية المخزون بالجرد</button>` : ''}
        <button type="submit" class="btn btn-primary btn-block">${id ? 'حفظ التعديلات' : 'إضافة الصنف'}</button>
        <p class="error-line" id="inv-error" role="alert"></p>
      </form>`;

    box.querySelector('#inv-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const price = parseEgpToPiastres(fd.get('price'));
      const costRaw = String(fd.get('cost') || '').trim();
      const cost = costRaw === '' ? 0 : parseEgpToPiastres(costRaw);
      const minStock = Number(fd.get('minStock') || 0);
      if (price === null) { $('#inv-error').textContent = 'سعر البيع غير صالح (مثال: 125.50).'; return; }
      if (cost === null) { $('#inv-error').textContent = 'سعر الشراء غير صالح (مثال: 90.00).'; return; }
      const input = {
        name: fd.get('name'), partNumber: fd.get('partNumber'), barcode: fd.get('barcode'),
        categoryName: fd.get('categoryName'), brandName: fd.get('brandName'),
        priceSalePiastres: price, costPiastres: cost, minStock, location: fd.get('location'),
        status: fd.get('status'), description: fd.get('description'),
        compatibility: String(fd.get('compat') || '').split('\n').filter(Boolean).map((line) => {
          const [brand = '', model = '', year = '', engineType = ''] = line.split(' - ').map((x) => x.trim());
          return { brand, model, year, engineType };
        }),
      };
      try {
        if (id) await updateProduct(db, id, input);
        else await createProduct(db, input);
        showToast(id ? 'تم حفظ التعديلات' : 'تمت إضافة الصنف', 'success');
        box.innerHTML = '';
        await drawList();
      } catch (err) {
        $('#inv-error').textContent = friendlyErrorMessage(err);
      }
    });

    box.querySelector('#inv-count')?.addEventListener('click', async () => {
      const counted = box.querySelector('[name="counted"]').value.trim();
      if (counted === '') { $('#inv-error').textContent = 'أدخل الكمية المجرودة.'; return; }
      try {
        const r = await adjustStockToCount(db, id, Number(counted), box.querySelector('[name="countNote"]').value || 'جرد');
        showToast(r.delta === 0 ? 'الكمية مطابقة، لا يوجد فرق' : `تمت التسوية (${r.delta > 0 ? '+' : ''}${r.delta})`, 'success');
        await openForm(id);
        await drawList();
      } catch (err) { $('#inv-error').textContent = friendlyErrorMessage(err); }
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#inv-search').addEventListener('input', (e) => { filter = e.target.value; drawList(); });
  $('#inv-low').addEventListener('change', (e) => { lowOnly = e.target.checked; drawList(); });
  $('#inv-new').addEventListener('click', () => openForm(null));
  $('#inv-list').addEventListener('click', (e) => {
    const id = e.target.closest('[data-edit]')?.dataset.edit;
    if (id) openForm(id);
  });

  await drawList();
}
