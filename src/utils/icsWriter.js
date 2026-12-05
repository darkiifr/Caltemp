/**
 * iCalendar (RFC 5545) writer for Caltemp events.
 *
 * Used by ICS export and CalDAV push. Text is escaped and lines are folded at
 * 75 octets; all-day events use VALUE=DATE; native recurrences become RRULE;
 * reminders become a display VALARM.
 */
import ICAL from 'ical.js';

const RRULES = { daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' };

export function escapeText(value = '') {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

export function foldLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const charSize = encoder.encode(char).length;
    const limit = parts.length ? 74 : 75;
    if (size + charSize > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += charSize;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function utcStamp(date) {
  return new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function dateStamp(date) {
  const d = new Date(date);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function eventUid(event) {
  return event.uid || event.externalId?.split('#')[0] || `${event.id}@caltemp`;
}

/** VEVENT lines (without the VCALENDAR wrapper). */
export function eventToVEventLines(event, { now = new Date() } = {}) {
  const start = new Date(event.date);
  const duration = Math.max(1, Number(event.durationMinutes) || 60);
  const lines = ['BEGIN:VEVENT', `UID:${eventUid(event)}`, `DTSTAMP:${utcStamp(now)}`];

  if (event.allDay) {
    const days = Math.max(1, Math.round(duration / 1440));
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
    lines.push(`DTSTART;VALUE=DATE:${dateStamp(start)}`, `DTEND;VALUE=DATE:${dateStamp(end)}`);
  } else {
    lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(start.getTime() + duration * 60000)}`);
  }

  lines.push(`SUMMARY:${escapeText(event.title || 'Sans titre')}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.geo && Number.isFinite(event.geo.lat)) lines.push(`GEO:${event.geo.lat};${event.geo.lng}`);
  if (event.url) lines.push(`URL:${event.url}`);
  if (event.status) lines.push(`STATUS:${String(event.status).toUpperCase()}`);
  if (event.transparency) lines.push(`TRANSP:${String(event.transparency).toUpperCase()}`);
  const categories = (event.sourceCategories?.length ? event.sourceCategories : [event.category]).filter(Boolean);
  if (categories.length) lines.push(`CATEGORIES:${categories.map(escapeText).join(',')}`);
  if (RRULES[event.recurrence]) {
    lines.push(`RRULE:${RRULES[event.recurrence]}`);
    for (const time of event.exdates || []) {
      const excluded = new Date(time);
      if (Number.isNaN(excluded.getTime())) continue;
      lines.push(event.allDay ? `EXDATE;VALUE=DATE:${dateStamp(excluded)}` : `EXDATE:${utcStamp(excluded)}`);
    }
  }
  if (Number.isFinite(event.sequence)) lines.push(`SEQUENCE:${event.sequence}`);
  lines.push(`LAST-MODIFIED:${utcStamp(now)}`);
  if (event.reminder) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(event.title || 'Rappel')}`, 'TRIGGER:-PT15M', 'END:VALARM');
  }
  lines.push('END:VEVENT');
  return lines;
}

export function eventsToICalendar(events = [], { now = new Date(), method = '' } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Caltemp//Caltemp//FR', 'CALSCALE:GREGORIAN'];
  if (method) lines.push(`METHOD:${method}`);
  for (const event of events) lines.push(...eventToVEventLines(event, { now }));
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

const MANAGED_PROPERTIES = ['dtstart', 'dtend', 'duration', 'summary', 'description', 'location', 'geo', 'url', 'status', 'transp', 'rrule', 'exdate', 'last-modified', 'dtstamp', 'categories', 'sequence'];

/**
 * Updates the VEVENT of an existing iCalendar object with the event's fields,
 * keeping every property Caltemp does not manage (attendees, organizer,
 * X- properties, exceptions, VTIMEZONEs...). Falls back to a fresh object when
 * the original cannot be parsed.
 */
export function patchICalendarObject(rawIcs, event, { now = new Date() } = {}) {
  let calendar;
  try {
    calendar = new ICAL.Component(ICAL.parse(rawIcs));
  } catch {
    return eventsToICalendar([event], { now });
  }
  const uid = eventUid(event);
  const master = calendar.getAllSubcomponents('vevent')
    .find(vevent => !vevent.getFirstProperty('recurrence-id') && (vevent.getFirstPropertyValue('uid') || '') === uid)
    || calendar.getAllSubcomponents('vevent').find(vevent => !vevent.getFirstProperty('recurrence-id'));
  if (!master) return eventsToICalendar([event], { now });

  const previousSequence = Number(master.getFirstPropertyValue('sequence'));
  const fresh = new ICAL.Component(ICAL.parse(eventsToICalendar([{
    ...event,
    uid,
    sequence: Number.isFinite(previousSequence) ? previousSequence + 1 : 1,
  }], { now })));
  const replacement = fresh.getFirstSubcomponent('vevent');

  for (const name of MANAGED_PROPERTIES) master.removeAllProperties(name);
  for (const name of MANAGED_PROPERTIES) {
    for (const property of replacement.getAllProperties(name)) master.addProperty(property);
  }
  // Only touch our own alarm; keep alarms set elsewhere.
  if (event.reminder && !master.getAllSubcomponents('valarm').length) {
    for (const alarm of replacement.getAllSubcomponents('valarm')) master.addSubcomponent(alarm);
  }
  return calendar.toString().replace(/\r?\n/g, '\r\n');
}
