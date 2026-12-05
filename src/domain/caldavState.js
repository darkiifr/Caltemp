/**
 * Light CalDAV bookkeeping shared by the app shell (no network, no ICS
 * parser): dirty detection, tombstones and status text. The sync engine in
 * `services/caldav.js` is loaded on demand.
 */

export const CALDAV_STATE_FILE = 'caldav.json';

export const CALDAV_PUSHED_FIELDS = ['title', 'date', 'durationMinutes', 'allDay', 'recurrence', 'description', 'location', 'url', 'status', 'transparency', 'geo', 'reminder'];

// FNV-1a of the fields Caltemp pushes.
export function hashSyncedFields(event) {
  const values = CALDAV_PUSHED_FIELDS.map(field => event[field] ?? null);
  // Appended only when set, so hashes of events without exceptions are unchanged.
  if (event.exdates?.length) values.push(event.exdates);
  const input = JSON.stringify(values);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function isCaldavDirty(event) {
  if (!event.caldav) return false;
  if (event.caldav.readOnly) return false;
  if (!event.caldav.href) return true;
  return event.caldav.hash !== hashSyncedFields(event);
}

/** Tombstone for a deleted CalDAV event, or null when nothing must be deleted remotely. */
export function tombstoneFor(event) {
  if (!event?.caldav?.href || event.caldav.readOnly) return null;
  return { accountId: event.caldav.accountId, href: event.caldav.href, etag: event.caldav.etag || null, title: event.title };
}

export function caldavSyncMessage(stats) {
  const parts = [];
  if (stats.pulled) parts.push(`${stats.pulled} reçu(s)`);
  if (stats.pushed) parts.push(`${stats.pushed} envoyé(s)`);
  if (stats.deletedRemote || stats.deletedLocal) parts.push(`${stats.deletedRemote + stats.deletedLocal} supprimé(s)`);
  if (stats.conflicts) parts.push(`${stats.conflicts} conflit(s) résolu(s)`);
  return parts.length ? parts.join(', ') : 'À jour';
}
