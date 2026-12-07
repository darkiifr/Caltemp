/**
 * CalDAV account records stored in settings. Passwords are NOT stored here:
 * they live in the native secret store (see `caldav_secret_*` commands).
 * Leaf module: no imports.
 */

export const CALDAV_SYNC_STATE_FIELDS = ['lastSyncAt', 'lastError', 'ctag', 'syncToken', 'status'];

function cleanUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function normalizeCaldavAccount(account = {}) {
  const interval = Number(account.syncIntervalMinutes);
  return {
    id: String(account.id || `caldav-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    label: String(account.label || account.calendarName || 'Agenda CalDAV'),
    serverUrl: cleanUrl(account.serverUrl),
    username: String(account.username || ''),
    calendarUrl: cleanUrl(account.calendarUrl),
    calendarName: String(account.calendarName || ''),
    color: account.color || '#6e8efb',
    enabled: account.enabled !== false,
    readOnly: Boolean(account.readOnly),
    // New local events go to this calendar when it is the default target.
    defaultTarget: Boolean(account.defaultTarget),
    profile: account.profile || null,
    syncIntervalMinutes: Number.isFinite(interval) && interval >= 5 ? Math.min(interval, 24 * 60) : 15,
    lastSyncAt: account.lastSyncAt || null,
    lastError: account.lastError || '',
    ctag: account.ctag || null,
    syncToken: account.syncToken || null,
    status: account.status || 'idle',
  };
}

export function normalizeCaldavAccounts(accounts) {
  if (!Array.isArray(accounts)) return [];
  const seen = new Set();
  return accounts
    .map(normalizeCaldavAccount)
    .filter(account => !seen.has(account.id) && seen.add(account.id));
}

/** Keeps background sync status from `latest` when saving an older copy of the accounts. */
export function mergeCaldavSyncState(accounts = [], latest = []) {
  const byId = new Map(latest.map(account => [account.id, account]));
  return accounts.map(account => {
    const current = byId.get(account.id);
    if (!current) return account;
    const merged = { ...account };
    for (const field of CALDAV_SYNC_STATE_FIELDS) merged[field] = current[field];
    return merged;
  });
}
