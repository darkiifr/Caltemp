import { describe, expect, it } from 'vitest';
import { buildDailyBriefing, buildWeeklyReview, computeTimeAnalytics, startOfWeek } from './insights';
import { detectConflicts, findFreeWindows, formatAvailabilityText } from './availability';
import { filterByProfile, DEFAULT_PROFILES } from './profiles';

const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const events = [
  { id: 'a', title: 'Sprint', category: 'dev', date: at(7, 9), durationMinutes: 60 },
  { id: 'b', title: 'Review', category: 'dev', date: at(7, 9, 30), durationMinutes: 60 },
  { id: 'c', title: 'Sport', category: 'sport', date: at(8, 18), durationMinutes: 90 },
];

describe('insights', () => {
  it('aggregates time by category and profile', () => {
    const start = startOfWeek(new Date(2026, 11, 9));
    const analytics = computeTimeAnalytics({ events, start, end: new Date(start.getTime() + 7 * 86400000), profiles: DEFAULT_PROFILES });
    expect(analytics.totalMinutes).toBe(210);
    expect(analytics.byCategory[0]).toEqual({ key: 'dev', minutes: 120 });
    expect(analytics.byProfile.find(p => p.key === 'personal').minutes).toBe(90);
  });

  it('detects overlapping events', () => {
    const conflicts = detectConflicts(events, new Date(2026, 11, 7), new Date(2026, 11, 8));
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].overlapMinutes).toBe(30);
  });

  it('builds a daily briefing', () => {
    const briefing = buildDailyBriefing({ events, now: new Date(2026, 11, 7, 7, 0) });
    expect(briefing.timed).toHaveLength(2);
    expect(briefing.next.id).toBe('a');
    expect(briefing.conflicts).toHaveLength(1);
    expect(briefing.summary).toContain('chevauchement');
  });

  it('builds a weekly review with suggestions', () => {
    const review = buildWeeklyReview({ events, now: new Date(2026, 11, 9) });
    expect(review.current.eventCount).toBe(3);
    expect(Array.isArray(review.suggestions)).toBe(true);
  });

  it('lists free windows without leaking event details', () => {
    const windows = findFreeWindows(events, { from: new Date(2026, 11, 7, 8), days: 1 });
    expect(windows[0].label).toBe('10:30–18:00');
    const text = formatAvailabilityText(windows);
    expect(text).not.toContain('Sprint');
  });

  it('filters by profile but keeps unassigned items', () => {
    const items = [...events, { id: 'x', category: 'unknown' }];
    expect(filterByProfile(items, 'work').map(e => e.id)).toEqual(['a', 'b', 'x']);
  });
});
