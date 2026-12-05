// AUTO PRO - settings (key-value, stored in the `settings` table).

export const DEFAULT_SETTINGS = Object.freeze({
  businessName: 'AUTO PRO',
  businessSubtitle: 'Automotive Parts & Service',
  businessPhone: '',
  businessAddress: '',
  currency: 'EGP',
  theme: 'light', // 'dark' | 'light'. The shop opens bright; dark stays in settings.
  themeMigrated: false, // one-time move off the old dark default
  autoLockMinutes: 5, // 0 = never auto-lock
  openingCashPiastres: 0,
  autoBackupEnabled: true,
  backupIntervalHours: 24,
  internalBackupsKept: 5,
  externalReminderDays: 7,
  allowNegativeStock: false,
  lastInternalBackupAt: null,
  lastExternalExportAt: null,
  failedPinAttempts: 0,
  lastFailedPinAt: null,
});

const ALLOWED_THEMES = ['dark', 'light'];

// Insert any missing default keys without overwriting values the user already set.
export async function seedDefaultSettings(db) {
  await db.transaction('rw', db.settings, async () => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      const existing = await db.settings.get(key);
      if (!existing) await db.settings.put({ key, value });
    }
  });
}

export async function getSetting(db, key) {
  const row = await db.settings.get(key);
  if (row) return row.value;
  return DEFAULT_SETTINGS[key];
}

export async function setSetting(db, key, value) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
    throw new Error(`إعداد غير معروف: ${key}`);
  }
  if (key === 'theme' && !ALLOWED_THEMES.includes(value)) {
    throw new Error('قيمة الثيم غير صالحة.');
  }
  await db.settings.put({ key, value });
}

export async function getAllSettings(db) {
  const rows = await db.settings.toArray();
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) result[row.key] = row.value;
  return result;
}

// Apply the theme to the document. The CSS in styles/main.css reads [data-theme].
export function applyTheme(theme) {
  const value = ALLOWED_THEMES.includes(theme) ? theme : DEFAULT_SETTINGS.theme;
  document.documentElement.setAttribute('data-theme', value);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', value === 'light' ? '#eef1f6' : '#0b1a2e');
}
