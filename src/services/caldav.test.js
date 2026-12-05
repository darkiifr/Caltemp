import { describe, expect, it } from 'vitest';
import { discoverCalendars, hashSyncedFields, isCaldavDirty, syncCaldavAccount, tombstoneFor } from './caldav';
import { normalizeEvent } from '../domain/events';

const BASE = 'https://dav.example.test';
const CAL = `${BASE}/cal/user/work/`;

function vevent(uid, title, start = '20261207T090000Z', extra = '') {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20261201T000000Z\r\nDTSTART:${start}\r\nDTEND:20261207T100000Z\r\nSUMMARY:${title}\r\n${extra}END:VEVENT\r\nEND:VCALENDAR\r\n`;
}

/** Minimal CalDAV server: enough of RFC 4791 for the client. */
function createServer() {
  const objects = new Map();
  let ctag = 1;
  let etagCounter = 1;
  const log = [];
  const put = (href, data) => {
    objects.set(href, { data, etag: `"e${etagCounter += 1}"` });
    ctag += 1;
  };
  const ms = (responses) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${responses}</d:multistatus>`;
  const res = (status, body = '', headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: new Headers(headers), text: async () => body });

  const fetcher = async (url, init = {}) => {
    const method = init.method || 'GET';
    const path = new URL(url).pathname;
    log.push(`${method} ${path}`);
    if (init.headers?.Authorization !== `Basic ${btoa('alice:secret')}`) return res(401);
    if (method === 'PROPFIND') {
      if (path === '/.well-known/caldav' || path === '/') {
        return res(207, ms(`<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/principals/alice/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
      }
      if (path === '/principals/alice/') {
        return res(207, ms(`<d:response><d:href>/principals/alice/</d:href><d:propstat><d:prop><c:calendar-home-set><d:href>/cal/user/</d:href></c:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
      }
      if (path === '/cal/user/') {
        return res(207, ms(`<d:response><d:href>/cal/user/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
          <d:response><d:href>/cal/user/work/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Travail</d:displayname><cs:getctag>${ctag}</cs:getctag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
      }
      if (path === '/cal/user/work/') {
        return res(207, ms(`<d:response><d:href>/cal/user/work/</d:href><d:propstat><d:prop><cs:getctag>${ctag}</cs:getctag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
      }
      return res(404);
    }
    if (method === 'REPORT') {
      if (init.body.includes('calendar-query')) {
        return res(207, ms(Array.from(objects).map(([href, obj]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${obj.etag}</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')));
      }
      const hrefs = Array.from(init.body.matchAll(/<d:href>([^<]+)<\/d:href>/g)).map(m => m[1]);
      return res(207, ms(hrefs.filter(h => objects.has(h)).map(h => `<d:response><d:href>${h}</d:href><d:propstat><d:prop><d:getetag>${objects.get(h).etag}</d:getetag><c:calendar-data>${objects.get(h).data.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')));
    }
    if (method === 'GET') {
      const obj = objects.get(path);
      return obj ? res(200, obj.data, { etag: obj.etag }) : res(404);
    }
    if (method === 'PUT') {
      const existing = objects.get(path);
      if (init.headers['If-None-Match'] === '*' && existing) return res(412);
      if (init.headers['If-Match'] && (!existing || existing.etag !== init.headers['If-Match'])) return res(412);
      put(path, init.body);
      return res(existing ? 204 : 201, '', { etag: objects.get(path).etag });
    }
    if (method === 'DELETE') {
      if (!objects.has(path)) return res(404);
      objects.delete(path);
      ctag += 1;
      return res(204);
    }
    return res(405);
  };
  return { fetcher, objects, put, log };
}

const account = { id: 'acc', label: 'Travail', username: 'alice', calendarUrl: CAL, color: '#123456', readOnly: false };
const normalize = (event) => normalizeEvent(event, {});
const sync = (server, events, extra = {}) => syncCaldavAccount({ account: extra.account || account, password: 'secret', events, fetcher: server.fetcher, normalize, now: new Date(2026, 11, 5), ...extra });

describe('CalDAV', () => {
  it('discovers calendars through the well-known URL and principal', async () => {
    const server = createServer();
    const calendars = await discoverCalendars({ serverUrl: `${BASE}/`, username: 'alice', password: 'secret', fetcher: server.fetcher });
    expect(calendars).toEqual([expect.objectContaining({ url: CAL, name: 'Travail', readOnly: false })]);
  });

  it('rejects wrong credentials with a clear message', async () => {
    const server = createServer();
    await expect(discoverCalendars({ serverUrl: `${BASE}/`, username: 'alice', password: 'nope', fetcher: server.fetcher }))
      .rejects.toThrow('Identifiants refusés');
  });

  it('pulls server events and keeps them clean (not re-pushed)', async () => {
    const server = createServer();
    server.put('/cal/user/work/a.ics', vevent('a', 'Planning'));
    const first = await sync(server, []);
    expect(first.events).toHaveLength(1);
    expect(first.events[0]).toMatchObject({ title: 'Planning', source: 'caldav', caldav: { href: `${CAL}a.ics` } });
    expect(isCaldavDirty(first.events[0])).toBe(false);

    // Second sync: ctag unchanged → nothing fetched, nothing pushed.
    server.log.length = 0;
    const second = await sync(server, first.events, { account: first.account });
    expect(second.changed).toBe(false);
    expect(server.log.filter(l => l.startsWith('PUT') || l.startsWith('REPORT'))).toEqual([]);
  });

  it('pushes local creations, edits (keeping foreign properties) and deletions', async () => {
    const server = createServer();
    server.put('/cal/user/work/a.ics', vevent('a', 'Planning', '20261207T090000Z', 'ATTENDEE:mailto:bob@example.test\r\n'));
    const pulled = await sync(server, []);

    const created = normalize({ id: 'local1', title: 'Nouveau', date: new Date(2026, 11, 8, 14).toISOString(), caldav: { accountId: 'acc', href: null } });
    const edited = { ...pulled.events[0], title: 'Planning (déplacé)' };
    const pushed = await sync(server, [edited, created], { account: pulled.account });
    expect(pushed.stats.pushed).toBe(2);
    expect(server.objects.get('/cal/user/work/a.ics').data).toContain('SUMMARY:Planning (déplacé)');
    expect(server.objects.get('/cal/user/work/a.ics').data).toContain('ATTENDEE:mailto:bob@example.test');
    expect(Array.from(server.objects.keys()).some(href => href.includes('local1'))).toBe(true);
    expect(pushed.events.every(event => !isCaldavDirty(event))).toBe(true);

    const toDelete = pushed.events.find(event => event.title === 'Nouveau');
    const remaining = pushed.events.filter(event => event !== toDelete);
    const deleted = await sync(server, remaining, { account: pushed.account, tombstones: [tombstoneFor(toDelete)] });
    expect(deleted.stats.deletedRemote).toBe(1);
    expect(server.objects.size).toBe(1);
    expect(deleted.tombstones).toEqual([]);
  });

  it('removes events deleted on the server and keeps local state on updates', async () => {
    const server = createServer();
    server.put('/cal/user/work/a.ics', vevent('a', 'A'));
    server.put('/cal/user/work/b.ics', vevent('b', 'B'));
    const pulled = await sync(server, []);
    const withLocalState = pulled.events.map(event => (event.title === 'A' ? { ...event, todos: [{ text: 'prep' }] } : event));
    server.objects.delete('/cal/user/work/b.ics');
    server.put('/cal/user/work/a.ics', vevent('a', 'A v2'));
    const next = await sync(server, withLocalState, { account: pulled.account });
    expect(next.events.map(e => e.title)).toEqual(['A v2']);
    expect(next.events[0].todos).toEqual([{ text: 'prep' }]);
    expect(next.events[0].id).toBe(withLocalState[0].id);
  });

  it('hashes only pushed fields', () => {
    const event = { title: 'x', date: '2026-01-01T00:00:00.000Z' };
    expect(hashSyncedFields(event)).toBe(hashSyncedFields({ ...event, notifiedOccurrences: { a: 1 } }));
    expect(hashSyncedFields(event)).not.toBe(hashSyncedFields({ ...event, title: 'y' }));
  });
});
