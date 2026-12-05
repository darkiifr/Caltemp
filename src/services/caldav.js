/**
 * Bidirectional CalDAV synchronisation (RFC 4791).
 *
 * - Discovery: well-known URL → current-user-principal → calendar-home-set →
 *   calendars (Depth 1 PROPFIND).
 * - Pull: ETag listing (calendar-query, no data) then calendar-multiget for
 *   new/changed objects only. A stable getctag short-circuits the whole pull.
 * - Push: local changes are detected by hashing the synced fields
 *   (`event.caldav.hash`), so every edit path (editor, drag & drop, Dexter,
 *   extensions, undo) is covered without hooks. Updates re-read the server
 *   object and patch it, keeping attendees/alarms/X- properties Caltemp does
 *   not manage. Deletions go through tombstones.
 * - Conflicts: a local edit wins over a concurrent server edit (If-Match on the
 *   freshly read ETag); a server deletion wins over an unedited local copy.
 *
 * Network goes through the injected `fetcher` (Tauri HTTP plugin in the app).
 */
import { parseICS } from '../utils/ics';
import { eventUid, eventsToICalendar, patchICalendarObject } from '../utils/icsWriter';

export const CALDAV_STATE_FILE = 'caldav.json';
const MULTIGET_BATCH = 40;
const LOCAL_STATE_FIELDS = ['notifiedOccurrences', 'reminderSnoozes', 'todos', 'profile', 'travelMinutes', 'taskId', 'kind'];
export const CALDAV_PUSHED_FIELDS = ['title', 'date', 'durationMinutes', 'allDay', 'recurrence', 'description', 'location', 'url', 'status', 'transparency', 'geo', 'reminder'];

const DAV = 'DAV:';
const CALDAV_NS = 'urn:ietf:params:xml:ns:caldav';
const CS = 'http://calendarserver.org/ns/';
const APPLE = 'http://apple.com/ns/ical/';

export class CaldavError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'CaldavError';
    this.status = status;
  }
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

export function basicAuth(username, password) {
  return `Basic ${base64(`${username}:${password}`)}`;
}

function header(response, name) {
  if (!response?.headers) return '';
  if (typeof response.headers.get === 'function') return response.headers.get(name) || '';
  return response.headers[name] || response.headers[name.toLowerCase()] || '';
}

export function resolveUrl(href, base) {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

function hrefPath(url) {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return url;
  }
}

function sameResource(a, b) {
  return hrefPath(a).replace(/\/$/, '') === hrefPath(b).replace(/\/$/, '');
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// FNV-1a of the fields Caltemp pushes.
export function hashSyncedFields(event) {
  const input = JSON.stringify(CALDAV_PUSHED_FIELDS.map(field => event[field] ?? null));
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function parseMultistatus(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new CaldavError('Réponse XML invalide du serveur CalDAV.');
  const responses = [];
  for (const response of Array.from(doc.getElementsByTagNameNS(DAV, 'response'))) {
    const href = response.getElementsByTagNameNS(DAV, 'href')[0]?.textContent?.trim() || '';
    const props = {};
    let status = 200;
    for (const propstat of Array.from(response.getElementsByTagNameNS(DAV, 'propstat'))) {
      const statusText = propstat.getElementsByTagNameNS(DAV, 'status')[0]?.textContent || '';
      const code = Number(statusText.match(/\s(\d{3})\s/)?.[1] || 200);
      if (code >= 300) continue;
      const prop = propstat.getElementsByTagNameNS(DAV, 'prop')[0];
      if (!prop) continue;
      for (const child of Array.from(prop.children)) props[`${child.namespaceURI}|${child.localName}`] = child;
    }
    const responseStatus = Array.from(response.children).find(child => child.localName === 'status' && child.namespaceURI === DAV);
    if (responseStatus) status = Number(responseStatus.textContent.match(/\s(\d{3})\s/)?.[1] || 200);
    responses.push({ href, props, status });
  }
  return responses;
}

const text = (props, ns, name) => props[`${ns}|${name}`]?.textContent?.trim() || '';
const childHref = (props, ns, name) => props[`${ns}|${name}`]?.getElementsByTagNameNS(DAV, 'href')[0]?.textContent?.trim() || '';

export function createCaldavClient({ fetcher, username, password }) {
  if (typeof fetcher !== 'function') throw new CaldavError('Le moteur réseau est indisponible.');
  const authorization = basicAuth(username, password);

  async function request(url, { method = 'GET', headers = {}, body, depth } = {}) {
    let response;
    try {
      response = await fetcher(url, {
        method,
        headers: {
          Authorization: authorization,
          ...(body && { 'Content-Type': method === 'PUT' ? 'text/calendar; charset=utf-8' : 'application/xml; charset=utf-8' }),
          ...(depth !== undefined && { Depth: String(depth) }),
          ...headers,
        },
        ...(body !== undefined && { body }),
      });
    } catch (error) {
      throw new CaldavError(`Serveur injoignable : ${error?.message || error}`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new CaldavError('Identifiants refusés par le serveur CalDAV.', response.status);
    }
    return response;
  }

  async function propfind(url, depth, propXml) {
    const response = await request(url, {
      method: 'PROPFIND',
      depth,
      body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="${CALDAV_NS}" xmlns:cs="${CS}" xmlns:ic="${APPLE}"><d:prop>${propXml}</d:prop></d:propfind>`,
    });
    if (response.status !== 207) throw new CaldavError(`PROPFIND a échoué (${response.status}).`, response.status);
    return parseMultistatus(await response.text());
  }

  async function report(url, body, depth = 1) {
    const response = await request(url, { method: 'REPORT', depth, body });
    if (response.status !== 207) throw new CaldavError(`REPORT a échoué (${response.status}).`, response.status);
    return parseMultistatus(await response.text());
  }

  return { request, propfind, report };
}

/**
 * Finds the user's calendars from a server URL (any URL on the server works:
 * root, principal, calendar home or a calendar itself).
 */
export async function discoverCalendars({ serverUrl, username, password, fetcher }) {
  const client = createCaldavClient({ fetcher, username, password });
  const candidates = [serverUrl];
  try {
    const origin = new URL(serverUrl).origin;
    candidates.push(`${origin}/.well-known/caldav`);
  } catch {
    throw new CaldavError('Adresse du serveur invalide.');
  }

  let principalUrl = '';
  let lastError = null;
  for (const candidate of candidates) {
    try {
      const [entry] = await client.propfind(candidate, 0, '<d:current-user-principal/><c:calendar-home-set/><d:resourcetype/>');
      if (!entry) continue;
      const home = childHref(entry.props, CALDAV_NS, 'calendar-home-set');
      if (home) {
        return listCalendars(client, resolveUrl(home, candidate));
      }
      const principal = childHref(entry.props, DAV, 'current-user-principal');
      if (principal) {
        principalUrl = resolveUrl(principal, candidate);
        break;
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      lastError = error;
    }
  }
  if (!principalUrl) throw lastError || new CaldavError('Aucun agenda CalDAV trouvé à cette adresse.');

  const [principal] = await client.propfind(principalUrl, 0, '<c:calendar-home-set/>');
  const home = principal && childHref(principal.props, CALDAV_NS, 'calendar-home-set');
  if (!home) throw new CaldavError('Le serveur n’indique pas de dossier d’agendas.');
  return listCalendars(client, resolveUrl(home, principalUrl));
}

async function listCalendars(client, homeUrl) {
  const entries = await client.propfind(homeUrl, 1,
    '<d:resourcetype/><d:displayname/><cs:getctag/><ic:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/>');
  return entries
    .filter(entry => entry.props[`${DAV}|resourcetype`]?.getElementsByTagNameNS(CALDAV_NS, 'calendar').length)
    .filter(entry => {
      const set = entry.props[`${CALDAV_NS}|supported-calendar-component-set`];
      if (!set) return true;
      return Array.from(set.getElementsByTagNameNS(CALDAV_NS, 'comp')).some(comp => comp.getAttribute('name') === 'VEVENT');
    })
    .map(entry => {
      const privileges = entry.props[`${DAV}|current-user-privilege-set`];
      const canWrite = !privileges
        || privileges.getElementsByTagNameNS(DAV, 'write').length > 0
        || privileges.getElementsByTagNameNS(DAV, 'write-content').length > 0
        || privileges.getElementsByTagNameNS(DAV, 'all').length > 0;
      const color = text(entry.props, APPLE, 'calendar-color');
      return {
        url: resolveUrl(entry.href, homeUrl),
        name: text(entry.props, DAV, 'displayname') || hrefPath(entry.href).split('/').filter(Boolean).pop() || 'Agenda',
        color: /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : null,
        ctag: text(entry.props, CS, 'getctag') || null,
        readOnly: !canWrite,
      };
    });
}

function belongsTo(event, accountId) {
  return event.caldav?.accountId === accountId;
}

export function isCaldavDirty(event) {
  if (!event.caldav) return false;
  if (event.caldav.readOnly) return false;
  if (!event.caldav.href) return true;
  return event.caldav.hash !== hashSyncedFields(event);
}

function objectUrlFor(calendarUrl, uid) {
  const base = calendarUrl.endsWith('/') ? calendarUrl : `${calendarUrl}/`;
  return `${base}${encodeURIComponent(uid.replace(/[^A-Za-z0-9@._-]/g, '-'))}.ics`;
}

function toLocalEvents(objectHref, etag, data, account, previousByKey, normalize) {
  const parsed = parseICS(data);
  const expanded = parsed.length > 1 || parsed.some(event => String(event.externalId || '').includes('#'));
  return parsed.map(event => {
    const key = `${objectHref}|${event.externalId || event.uid || ''}`;
    const previous = previousByKey.get(key);
    const merged = {
      ...event,
      id: previous?.id || event.id,
      source: 'caldav',
      importSourceLabel: account.label,
      color: previous?.color || account.color,
      ...(previous && Object.fromEntries(LOCAL_STATE_FIELDS.filter(field => previous[field] !== undefined).map(field => [field, previous[field]]))),
      ...(previous?.category && { category: previous.category }),
      ...(!previous && account.profile && { profile: account.profile }),
    };
    const normalized = normalize(merged);
    normalized.caldav = {
      accountId: account.id,
      href: objectHref,
      etag,
      // Series expanded from rich RRULEs, and read-only calendars, are not pushed back.
      readOnly: account.readOnly || expanded,
      hash: hashSyncedFields(normalized),
    };
    return normalized;
  });
}

/**
 * Synchronises one account. Pure with respect to app state: returns the new
 * events list and account fields; the caller commits them.
 *
 * @returns {Promise<{ events, account, tombstones, stats, changed }>}
 */
export async function syncCaldavAccount({ account, password, events = [], tombstones = [], fetcher, now = new Date(), force = false, normalize = (event) => event }) {
  if (!account.calendarUrl) throw new CaldavError('Aucun agenda sélectionné pour ce compte.');
  const client = createCaldavClient({ fetcher, username: account.username, password });
  const calendarUrl = account.calendarUrl;
  const stats = { pulled: 0, pushed: 0, deletedRemote: 0, deletedLocal: 0, conflicts: 0 };
  let working = events.slice();

  // A restored (undone) deletion must not be deleted on the server.
  const liveHrefs = new Set(working.filter(event => belongsTo(event, account.id) && event.caldav.href).map(event => event.caldav.href));
  let pendingTombstones = tombstones.filter(item => item.accountId === account.id && !liveHrefs.has(item.href));
  const otherTombstones = tombstones.filter(item => item.accountId !== account.id);

  // --- Push deletions ------------------------------------------------------
  if (!account.readOnly) {
    const remaining = [];
    for (const tombstone of pendingTombstones) {
      const response = await client.request(tombstone.href, {
        method: 'DELETE',
        headers: tombstone.etag ? { 'If-Match': tombstone.etag } : {},
      });
      if (response.ok || response.status === 404 || response.status === 410) stats.deletedRemote += 1;
      else if (response.status === 412) stats.conflicts += 1; // Changed on the server meanwhile: keep theirs.
      else remaining.push(tombstone);
    }
    pendingTombstones = remaining;
  }

  // --- Push creations and edits ------------------------------------------------
  if (!account.readOnly) {
    for (let index = 0; index < working.length; index += 1) {
      const event = working[index];
      if (!belongsTo(event, account.id) || !isCaldavDirty(event)) continue;

      if (!event.caldav.href) {
        const uid = eventUid(event);
        const href = objectUrlFor(calendarUrl, uid);
        const response = await client.request(href, {
          method: 'PUT',
          headers: { 'If-None-Match': '*' },
          body: eventsToICalendar([{ ...event, uid }], { now }),
        });
        if (!response.ok) throw new CaldavError(`Envoi de « ${event.title} » refusé (${response.status}).`, response.status);
        working[index] = { ...event, uid, caldav: { ...event.caldav, href, etag: header(response, 'etag') || null, hash: hashSyncedFields(event) } };
        stats.pushed += 1;
        continue;
      }

      // Re-read to patch the current server version (keeps foreign properties).
      const current = await client.request(event.caldav.href, { method: 'GET' });
      let body;
      let ifMatch = {};
      if (current.status === 404 || current.status === 410) {
        body = eventsToICalendar([event], { now });
        ifMatch = { 'If-None-Match': '*' };
      } else if (current.ok) {
        const serverEtag = header(current, 'etag');
        if (serverEtag && event.caldav.etag && serverEtag !== event.caldav.etag) stats.conflicts += 1;
        body = patchICalendarObject(await current.text(), event, { now });
        if (serverEtag) ifMatch = { 'If-Match': serverEtag };
      } else {
        throw new CaldavError(`Lecture de « ${event.title} » impossible (${current.status}).`, current.status);
      }
      const response = await client.request(event.caldav.href, { method: 'PUT', headers: ifMatch, body });
      if (response.status === 412) {
        stats.conflicts += 1;
        continue; // Server changed again between GET and PUT: retried on the next sync.
      }
      if (!response.ok) throw new CaldavError(`Mise à jour de « ${event.title} » refusée (${response.status}).`, response.status);
      working[index] = { ...event, caldav: { ...event.caldav, etag: header(response, 'etag') || null, hash: hashSyncedFields(event) } };
      stats.pushed += 1;
    }
  }

  // --- Pull --------------------------------------------------------------------
  const [calendarInfo] = await client.propfind(calendarUrl, 0, '<cs:getctag/><d:sync-token/>');
  const ctag = calendarInfo ? text(calendarInfo.props, CS, 'getctag') || text(calendarInfo.props, DAV, 'sync-token') : '';
  const pushedSomething = stats.pushed > 0 || stats.deletedRemote > 0;
  const missingEtags = working.some(event => belongsTo(event, account.id) && event.caldav.href && !event.caldav.etag);

  if (!force && ctag && ctag === account.ctag && !pushedSomething && !missingEtags) {
    return finish(false);
  }

  const listing = await client.report(calendarUrl,
    `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="${CALDAV_NS}"><d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"/></c:comp-filter></c:filter></c:calendar-query>`);
  const remote = new Map();
  for (const entry of listing) {
    const url = resolveUrl(entry.href, calendarUrl);
    if (sameResource(url, calendarUrl) || entry.status === 404) continue;
    remote.set(url, text(entry.props, DAV, 'getetag'));
  }

  const localByHref = new Map();
  for (const event of working) {
    if (!belongsTo(event, account.id) || !event.caldav.href) continue;
    const list = localByHref.get(event.caldav.href) || [];
    list.push(event);
    localByHref.set(event.caldav.href, list);
  }

  const toFetch = [];
  for (const [href, etag] of remote) {
    const local = localByHref.get(href);
    if (!local || !etag || local[0].caldav.etag !== etag) toFetch.push(href);
  }

  const replacements = new Map();
  for (let i = 0; i < toFetch.length; i += MULTIGET_BATCH) {
    const batch = toFetch.slice(i, i + MULTIGET_BATCH);
    const results = await client.report(calendarUrl,
      `<?xml version="1.0" encoding="utf-8"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="${CALDAV_NS}"><d:prop><d:getetag/><c:calendar-data/></d:prop>${batch.map(href => `<d:href>${escapeXml(hrefPath(href))}</d:href>`).join('')}</c:calendar-multiget>`);
    for (const entry of results) {
      const href = resolveUrl(entry.href, calendarUrl);
      const data = text(entry.props, CALDAV_NS, 'calendar-data');
      if (!data) continue;
      const previous = localByHref.get(href) || [];
      // Locally edited and not pushed (read-only expansion): keep the local copy.
      const previousByKey = new Map(previous.map(event => [`${href}|${event.externalId || event.uid || ''}`, event]));
      replacements.set(href, toLocalEvents(href, text(entry.props, DAV, 'getetag') || remote.get(href) || null, data, account, previousByKey, normalize));
      stats.pulled += 1;
    }
  }

  const next = [];
  const emitted = new Set();
  for (const event of working) {
    if (!belongsTo(event, account.id)) {
      next.push(event);
      continue;
    }
    const href = event.caldav.href;
    if (!href) {
      next.push(event); // Not pushed yet (read-only account or failed push).
      continue;
    }
    if (!remote.has(href)) {
      stats.deletedLocal += 1;
      continue; // Deleted on the server.
    }
    if (replacements.has(href)) {
      if (!emitted.has(href)) {
        emitted.add(href);
        next.push(...replacements.get(href));
      }
      continue;
    }
    next.push(event);
  }
  for (const [href, list] of replacements) {
    if (!emitted.has(href)) next.push(...list);
  }
  working = next;
  return finish(true);

  function finish(changed) {
    return {
      events: working,
      tombstones: [...otherTombstones, ...pendingTombstones],
      account: {
        ...account,
        ctag: ctag || account.ctag || null,
        lastSyncAt: now.toISOString(),
        lastError: '',
        status: 'ok',
      },
      stats,
      changed: changed || stats.pushed > 0,
    };
  }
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
