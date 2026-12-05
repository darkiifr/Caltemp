import { describe, expect, it } from 'vitest';
import { eventsToICalendar, foldLine, patchICalendarObject } from './icsWriter';
import { parseICS } from './ics';

describe('icsWriter', () => {
  it('round-trips excluded occurrences of a native series as EXDATE', () => {
    const start = new Date(2026, 11, 7, 9, 0);
    const skipped = new Date(2026, 11, 14, 9, 0).getTime();
    const ics = eventsToICalendar([{
      id: 'w', title: 'Hebdo', date: start.toISOString(), durationMinutes: 30, recurrence: 'weekly', exdates: [skipped],
    }]);
    expect(ics).toMatch(/EXDATE:\d{8}T\d{6}Z/);
    const [event] = parseICS(ics, { now: new Date(2026, 11, 1) });
    expect(event).toMatchObject({ recurrence: 'weekly', exdates: [skipped] });
  });

  it('round-trips through the parser with escaping, duration and recurrence', () => {
    const ics = eventsToICalendar([{
      id: '1', title: 'Point; budget, Q4', description: 'Ligne 1\nLigne 2', location: 'Salle B',
      date: '2026-12-07T09:00:00.000Z', durationMinutes: 90, recurrence: 'weekly', reminder: true,
    }]);
    expect(ics).toContain(String.raw`SUMMARY:Point\; budget\, Q4`);
    expect(ics).toContain('RRULE:FREQ=WEEKLY');
    expect(ics).toContain('BEGIN:VALARM');
    const [event] = parseICS(ics, { now: new Date('2026-12-01') });
    expect(event).toMatchObject({ title: 'Point; budget, Q4', description: 'Ligne 1\nLigne 2', durationMinutes: 90, recurrence: 'weekly', location: 'Salle B' });
  });

  it('writes all-day events as dates', () => {
    const ics = eventsToICalendar([{ id: '2', title: 'Congés', date: new Date(2026, 11, 24).toISOString(), allDay: true, durationMinutes: 1440 }]);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261224');
    expect(ics).toContain('DTEND;VALUE=DATE:20261225');
  });

  it('folds long lines at 75 octets', () => {
    const folded = foldLine(`SUMMARY:${'é'.repeat(60)}`);
    expect(folded.split('\r\n ').every(part => new TextEncoder().encode(part).length <= 75)).toBe(true);
  });

  it('patches an object without losing foreign properties', () => {
    const raw = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:u1\r\nDTSTART:20261207T090000Z\r\nDTEND:20261207T100000Z\r\nSUMMARY:Old\r\nSEQUENCE:3\r\nORGANIZER:mailto:a@b.c\r\nX-CUSTOM:keep\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const patched = patchICalendarObject(raw, { id: 'x', uid: 'u1', title: 'New', date: '2026-12-08T09:00:00.000Z', durationMinutes: 30 });
    expect(patched).toContain('SUMMARY:New');
    expect(patched).toContain('X-CUSTOM:keep');
    expect(patched).toContain('ORGANIZER:mailto:a@b.c');
    expect(patched).toContain('SEQUENCE:4');
    expect(patched).not.toContain('SUMMARY:Old');
  });
});
