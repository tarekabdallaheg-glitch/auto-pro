# المرحلة الثالثة - قائمة التوصيلات المطلوبة

كل وحدات المرحلة الثالثة مكتوبة في ملفات جديدة فقط. لم يُعدَّل أي ملف من المرحلتين الأولى والثانية
على فرع `phase-3`. لكي تظهر الشاشات الجديدة داخل التطبيق يجب إضافة التوصيلات الصغيرة التالية،
وهي كلها إضافات (سطر أو سطرين) ولا تحذف أو تغيّر أي منطق موجود.

الملفات المطلوب تعديلها أربعة فقط:

| الملف | نوع التغيير | حجم التغيير |
| --- | --- | --- |
| `src/app.js` | تسجيل المسارات واستدعاء الشاشة | ٣ أسطر |
| `src/modules/more/more-view.js` | روابط الوحدات الجديدة في "المزيد" | ٤ أسطر |
| `src/components/navigation/bottom-nav.js` | إضاءة تبويب "المزيد" على المسارات الجديدة | سطران |
| `service-worker.js` | إضافة الملفات الجديدة إلى APP_SHELL + رفع نسخة الكاش | ٢٣ سطراً |

لا يوجد أي تغيير في قاعدة البيانات: كل الجداول المستخدمة (shifts, expenses, vehicles, workOrders,
workOrderItems, services, customerPayments, supplierPayments, purchaseReturns, cashTransactions,
invoices, counters, auditLogs) موجودة أصلاً في مخطط الإصدار ١.

بديل أسرع: ملف `phase3-wiring.patch` في جذر الفرع يحتوي نفس التعديلات الأربعة كـ diff جاهز:

```bash
git checkout main
git apply phase3-wiring.patch
```

---

## ١. `src/app.js`

**أ) بعد آخر سطر import** (بعد `import { showToast } from './components/notifications/toast.js';`) أضف:

```js
import { PHASE3_ROUTES, renderPhase3 } from './modules/phase3/registry.js';
```

**ب) استبدل سطر ROUTES:**

قبل:
```js
const ROUTES = ['dashboard', 'pos', 'inventory', 'workshop', 'more', 'settings', 'backup', 'purchases', 'invoices'];
```

بعد:
```js
const ROUTES = ['dashboard', 'pos', 'inventory', 'workshop', 'more', 'settings', 'backup', 'purchases', 'invoices',
  ...PHASE3_ROUTES.map((r) => r.route)];
```

**ج) داخل `renderShell`** بعد سطر `invoices` وقبل `else renderPlaceholder(...)` أضف سطراً واحداً:

```js
    else if (route === 'invoices') await renderInvoices(content, ctx);
    else if (PHASE3_ROUTES.some((r) => r.route === route)) await renderPhase3(content, route, ctx);
    else renderPlaceholder(content, route);
```

المسارات المضافة: `phase3`, `shifts`, `cashier`, `treasury`, `expenses`, `customers`,
`suppliers`, `vehicles`, `work-orders`, `reports`.

---

## ٢. `src/modules/more/more-view.js`

**أ) أضف import بعد سطر utilities:**

```js
import { PHASE3_ROUTES } from '../phase3/registry.js';
```

**ب) احذف عناصر المرحلة الثالثة من `FUTURE_ITEMS`** (العملاء والسيارات، الموردون، الخزينة،
المصروفات، التقارير) لأنها أصبحت متاحة فعلاً:

```js
const FUTURE_ITEMS = [];
```

**ج) داخل `renderMore` أضف قبل `root.innerHTML`:**

```js
  const phase3 = PHASE3_ROUTES.filter((r) => r.route !== 'phase3').map((r) => `
    <li><a class="list-row" href="#/${r.route}"><span>${escapeHtml(r.title)}</span><span class="chevron">‹</span></a></li>`).join('');
```

**د) وداخل القالب** بعد قسم "متاح الآن":

```html
      <h3 class="section-title">وحدات المرحلة الثالثة</h3>
      <ul class="list">${phase3}</ul>
```

---

## ٣. `src/components/navigation/bottom-nav.js`

**أ) أضف import في أعلى الملف:**

```js
import { PHASE3_ROUTE_NAMES } from '../../modules/phase3/registry.js';
```

**ب) استبدل حساب `active` داخل `renderBottomNav`:**

قبل:
```js
    const active = activeRoute === item.route || (item.route === 'more' && ['settings', 'backup', 'purchases', 'invoices'].includes(activeRoute));
```

بعد:
```js
    const moreRoutes = ['settings', 'backup', 'purchases', 'invoices', ...PHASE3_ROUTE_NAMES];
    const active = activeRoute === item.route || (item.route === 'more' && moreRoutes.includes(activeRoute));
```

---

## ٤. `service-worker.js`

**أ) ارفع نسخة الكاش** (إلزامي، وإلا بقي التطبيق على الملفات القديمة):

```js
const CACHE_VERSION = 'auto-pro-v1.3.0';
```

**ب) أضف الملفات التالية إلى `APP_SHELL`** (قبل سطر `./src/styles/main.css`):

```js
  './src/modules/phase3/common.js',
  './src/modules/phase3/ui.js',
  './src/modules/phase3/registry.js',
  './src/modules/phase3/hub-view.js',
  './src/modules/phase3/shifts-view.js',
  './src/modules/phase3/cashier-view.js',
  './src/modules/phase3/treasury-view.js',
  './src/modules/phase3/expenses-view.js',
  './src/modules/phase3/customers-view.js',
  './src/modules/phase3/suppliers-view.js',
  './src/modules/phase3/vehicles-view.js',
  './src/modules/phase3/workshop-view.js',
  './src/modules/phase3/reports-view.js',
  './src/modules/shifts/shifts-service.js',
  './src/modules/treasury/treasury-service.js',
  './src/modules/expenses/expenses-service.js',
  './src/modules/customers/customers-service.js',
  './src/modules/suppliers/suppliers-service.js',
  './src/modules/vehicles/vehicles-service.js',
  './src/modules/workshop/workshop-service.js',
  './src/modules/reports/reports-service.js',
  './src/modules/pos/cashier-math.js',
```

بدون هذه الإضافة تعمل الشاشات الجديدة على الإنترنت فقط، وتفشل في وضع عدم الاتصال.

---

## ٥. `src/modules/pos/pos-view.js` (لماذا لم نلمسه)

شاشة الكاشير في المرحلة الثانية لم تُعدَّل. الفجوات الثلاث (حساب الباقي، خصم الفاتورة بالنسبة،
زر الطباعة) نُفِّذت في شاشة جديدة مستقلة هي `#/cashier` (ملف `src/modules/phase3/cashier-view.js`)
تستدعي نفس خدمة `postSale` القديمة، فالمخزون والتكلفة ورصيد العميل تتصرف بنفس الطريقة تماماً.
إن أراد المستخدم نقل هذه الإضافات إلى شاشة الكاشير القديمة نفسها، فذلك تعديل منفصل على
`pos-view.js` يحتاج موافقة مستقلة.

---

## الملفات الجديدة في الفرع

| الملف | الوظيفة |
| --- | --- |
| `src/modules/phase3/common.js` | تحقق المبالغ، طرق الدفع، الفترات الزمنية، CSV |
| `src/modules/phase3/ui.js` | عناصر الواجهة المشتركة (جداول، إحصاءات، نوافذ، تنزيل CSV) |
| `src/modules/phase3/registry.js` | سجل المسارات `PHASE3_ROUTES` و `renderPhase3` |
| `src/modules/phase3/hub-view.js` | صفحة تجمع كل شاشات المرحلة |
| `src/modules/phase3/shifts-view.js` | فتح/إغلاق الوردية وفرق الدرج |
| `src/modules/phase3/cashier-view.js` | كاشير سريع: الباقي، خصم الفاتورة، الطباعة |
| `src/modules/phase3/treasury-view.js` | أرصدة الخزائن، إيداع/سحب، تحويل، دفتر الحركة |
| `src/modules/phase3/expenses-view.js` | المصروفات وإلغاؤها |
| `src/modules/phase3/customers-view.js` | كشف حساب العميل وتحصيل المديونيات |
| `src/modules/phase3/suppliers-view.js` | سداد الموردين وكشف حسابهم ومرتجع المشتريات |
| `src/modules/phase3/vehicles-view.js` | تسجيل السيارات وسجل الصيانة |
| `src/modules/phase3/workshop-view.js` | أوامر الشغل: قطع، خدمات، خصم، إغلاق بفاتورة |
| `src/modules/phase3/reports-view.js` | الأرباح، أفضل الأصناف، المبيعات اليومية، المخزون، الحسابات |
| `src/modules/shifts/shifts-service.js` | خدمة الورديات |
| `src/modules/treasury/treasury-service.js` | خدمة الخزينة |
| `src/modules/expenses/expenses-service.js` | خدمة المصروفات |
| `src/modules/customers/customers-service.js` | تعديل العميل وتحصيل الدين وكشف الحساب |
| `src/modules/suppliers/suppliers-service.js` | سداد المورد ومرتجع المشتريات |
| `src/modules/vehicles/vehicles-service.js` | خدمة السيارات |
| `src/modules/workshop/workshop-service.js` | خدمة أوامر الشغل |
| `src/modules/reports/reports-service.js` | خدمة التقارير (قراءة فقط) |
| `src/modules/pos/cashier-math.js` | حسابات الباقي والنسبة وتوزيع خصم الفاتورة |
| `tests/phase3.test.mjs` | اختبارات الخدمات الجديدة |
| `tests/phase3-wiring.test.mjs` | اختبار يتحقق أن كل ملف جديد مذكور هنا وأن المسارات مسجلة |
| `PHASE3-WIRING.md` | هذا الملف |
| `phase3-wiring.patch` | نفس التعديلات كـ diff جاهز للتطبيق |
