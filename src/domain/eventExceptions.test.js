import { describe, expect, it } from 'vitest';
import {
  buildOccurrenceIndex,
  detachOccurrence,
  excludeOccurrence,
  getNextOccurrence,
  getOccurrencesOnDate,
  normalizeEvent,
  toDayKey,
} from './events';

const series = normalizeEvent({
  id: 'standup',
  title: 'Stand-up',
  date: new Date(2026, 11, 1, 9, 30).toISOString(),
  recurrence: 'daily',
  durationMinutes: 15,
  caldav: { accountId: 'acc', href: '/cal/standup.ics', etag: '"1"' },
  uid: 'standup@server',
});

describe('recurring exceptions', () => {
  it('skips excluded occurrences in day lookups, the index and the next occurrence', () => {
    const excluded = excludeOccurrence(series, new Date(2026, 11, 3, 9, 30));
    expect(excluded.exdates).toEqual([new Date(2026, 11, 3, 9, 30).getTime()]);
    expect(normalizeEvent(excluded).exdates).toEqual(excluded.exdates);

    expect(getOccurrencesOnDate([excluded], new Date(2026, 11, 3))).toHaveLength(0);
    expect(getOccurrencesOnDate([excluded], new Date(2026, 11, 4))).toHaveLength(1);

    const index = buildOccurrenceIndex([excluded], new Date(2026, 11, 1), new Date(2026, 11, 5));
    expect(index.has(toDayKey(new Date(2026, 11, 3)))).toBe(false);
    expect(index.has(toDayKey(new Date(2026, 11, 4)))).toBe(true);

    const next = getNextOccurrence(excluded, new Date(2026, 11, 3, 8, 0));
    expect(next.getTime()).toBe(new Date(2026, 11, 4, 9, 30).getTime());
  });

  it('skips an excluded first occurrence that is still in the future', () => {
    const excluded = excludeOccurrence(series, new Date(2026, 11, 1, 9, 30));
    const next = getNextOccurrence(excluded, new Date(2026, 10, 20));
    expect(next.getTime()).toBe(new Date(2026, 11, 2, 9, 30).getTime());
  });

  it('detaches one occurrence into a standalone event linked to its series', () => {
    const { series: updated, exception } = detachOccurrence(
      series,
      new Date(2026, 11, 3, 9, 30),
      { date: new Date(2026, 11, 3, 11, 0).toISOString() },
      { id: 'moved' },
    );
    expect(updated.exdates).toHaveLength(1);
    expect(updated.caldav.href).toBe('/cal/standup.ics');
    expect(exception).toMatchObject({ id: 'moved', recurrence: 'none', recurrenceOf: 'standup', title: 'Stand-up' });
    expect(exception.caldav).toEqual({ accountId: 'acc', href: null });
    expect(exception.uid).toBeUndefined();
    expect(exception.exdates).toBeUndefined();

    const day = getOccurrencesOnDate([updated, exception], new Date(2026, 11, 3));
    expect(day.map(item => item.id)).toEqual(['moved']);
    expect(new Date(day[0].date).getHours()).toBe(11);
  });

  it('leaves exdates off plain events', () => {
    expect('exdates' in normalizeEvent({ id: 'a', date: series.date, exdates: [1] })).toBe(false);
    expect(excludeOccurrence({ id: 'a', recurrence: 'none' }, new Date())).toEqual({ id: 'a', recurrence: 'none' });
  });
});
