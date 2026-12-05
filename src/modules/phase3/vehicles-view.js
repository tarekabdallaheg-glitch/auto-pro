// AUTO PRO phase 3 - vehicles: register a car, link it to a customer, see its service history.
import { escapeHtml, formatDate } from '../../core/utilities.js';
import { listCustomers } from '../customers/parties-service.js';
import { createVehicle, updateVehicle, listVehicles, getVehicleHistory } from '../vehicles/vehicles-service.js';
import { WO_STATUS } from '../workshop/workshop-service.js';
import { page, table, cell, money, textField, notifyOk, notifyError } from './ui.js';

export async function renderVehicles(root, { db }) {
  const state = { query: '', selectedId: null };

  root.innerHTML = page('السيارات', `
    <div class="form-card">
      <label class="field"><span>بحث بلوحة السيارة أو الاسم أو الشاسيه</span>
        <input id="veh-search" type="search" autocomplete="off" placeholder="اكتب للبحث" /></label>
      <ul class="list" id="veh-list"></ul>
    </div>
    <h3 class="section-title" id="veh-form-title">سيارة جديدة</h3>
    <div class="form-card">
      <label class="field"><span>العميل</span><select id="veh-customer"></select></label>
      <div class="row-2">
        ${textField('veh-plate', 'رقم اللوحة', 'مثال: 1234 أ ب ج', 20)}
        ${textField('veh-color', 'اللون', '', 30)}
      </div>
      <div class="row-2">
        ${textField('veh-brand', 'الماركة', '', 40)}
        ${textField('veh-model', 'الموديل', '', 40)}
      </div>
      <div class="row-2">
        <label class="field"><span>سنة الصنع</span><input id="veh-year" inputmode="numeric" maxlength="4" /></label>
        <label class="field"><span>قراءة العداد (كم)</span><input id="veh-odometer" inputmode="numeric" /></label>
      </div>
      ${textField('veh-chassis', 'رقم الشاسيه (اختياري)', '', 40)}
      ${textField('veh-note', 'ملاحظة (اختياري)')}
      <div class="row-2">
        <button type="button" class="btn btn-primary" id="veh-save">حفظ</button>
        <button type="button" class="btn btn-ghost" id="veh-reset">سيارة جديدة</button>
      </div>
    </div>
    <div id="veh-history"></div>`);

  const $ = (sel) => root.querySelector(sel);

  async function drawCustomers(selectedId = '') {
    const customers = await listCustomers(db);
    $('#veh-customer').innerHTML = `<option value="">بدون عميل</option>` + customers.map((c) =>
      `<option value="${escapeHtml(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  }

  async function drawList() {
    const rows = await listVehicles(db, { query: state.query });
    $('#veh-list').innerHTML = rows.length
      ? rows.map((v) => `
        <li><button type="button" class="list-row list-button" data-veh="${escapeHtml(v.id)}">
          <span>${escapeHtml(v.plate)}${v.brand || v.model ? `<small class="muted">${escapeHtml([v.brand, v.model, v.year].filter(Boolean).join(' '))}</small>` : ''}</span>
          <span class="small muted">${escapeHtml(v.customerName || 'بدون عميل')}</span>
        </button></li>`).join('')
      : '<li class="muted small">لا توجد سيارات مسجلة.</li>';
  }

  async function drawHistory() {
    const box = $('#veh-history');
    if (!state.selectedId) { box.innerHTML = ''; return; }
    const h = await getVehicleHistory(db, state.selectedId);
    if (!h) { box.innerHTML = ''; return; }
    const v = h.vehicle;
    box.innerHTML = `
      <h3 class="section-title">سجل ${escapeHtml(v.plate)}</h3>
      <p class="muted small">${escapeHtml([v.brand, v.model, v.year, v.color].filter(Boolean).join(' · '))}${v.odometer ? ` · ${v.odometer} كم` : ''}</p>
      ${table(['الأمر', 'الاستلام', 'الشكوى', 'الحالة', 'الإجمالي'],
        h.orders.map((w) => [
          cell(w.number), cell(formatDate(w.receivedAt)), cell(w.complaint || ''),
          cell(WO_STATUS[w.status] || w.status), money(w.totalPiastres || 0),
        ]),
        'لا يوجد سجل صيانة لهذه السيارة.')}`;
  }

  function fillForm(v) {
    $('#veh-plate').value = v?.plate || '';
    $('#veh-brand').value = v?.brand || '';
    $('#veh-model').value = v?.model || '';
    $('#veh-year').value = v?.year ?? '';
    $('#veh-color').value = v?.color || '';
    $('#veh-odometer').value = v?.odometer ?? '';
    $('#veh-chassis').value = v?.chassis || '';
    $('#veh-note').value = v?.note || '';
    drawCustomers(v?.customerId || '');
    $('#veh-form-title').textContent = v ? `تعديل ${v.plate}` : 'سيارة جديدة';
  }

  $('#veh-save').addEventListener('click', async () => {
    const data = {
      customerId: $('#veh-customer').value || null,
      plate: $('#veh-plate').value,
      brand: $('#veh-brand').value,
      model: $('#veh-model').value,
      year: $('#veh-year').value,
      color: $('#veh-color').value,
      odometer: $('#veh-odometer').value,
      chassis: $('#veh-chassis').value,
      note: $('#veh-note').value,
    };
    try {
      if (state.selectedId) await updateVehicle(db, state.selectedId, data);
      else state.selectedId = await createVehicle(db, data);
      notifyOk('تم حفظ السيارة');
      await drawList();
      await drawHistory();
      const h = await getVehicleHistory(db, state.selectedId);
      fillForm(h?.vehicle);
    } catch (err) { notifyError(err); }
  });

  $('#veh-reset').addEventListener('click', async () => {
    state.selectedId = null;
    fillForm(null);
    await drawHistory();
  });

  let timer = null;
  $('#veh-search').addEventListener('input', (e) => {
    state.query = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(drawList, 150);
  });

  $('#veh-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-veh]')?.dataset.veh;
    if (!id) return;
    state.selectedId = id;
    const h = await getVehicleHistory(db, id);
    fillForm(h?.vehicle);
    await drawHistory();
  });

  await drawCustomers();
  await drawList();
}
