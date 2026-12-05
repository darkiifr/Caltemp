/**
 * Conflict detection and availability.
 */
import { buildOccurrenceIndex, toDayKey } from './events';
import { findConflicts, getBusyIntervals, suggestTimeSlots } from './smartScheduling';

const DAY_MS = 86400000;

function blocks(event) {
  return !event.allDay && String(event.transparency || '').toUpperCase() !== 'TRANSPARENT';
}

function interval(occurrence) {
  const start = new Date(occurrence.date).getTime();
  return { start, end: start + (Number(occurrence.durationMinutes) || 60) * 60000 };
}

/**
 * Overlapping pairs of occurrences between two dates (inclusive days).
 * Returns `[{ a, b, overlapMinutes, day }]` sorted by time.
 */
export function detectConflicts(events = [], rangeStart = new Date(), rangeEnd = new Date(rangeStart.getTime() + 7 * DAY_MS)) {
  const index = buildOccurrenceIndex(events, rangeStart, rangeEnd);
  const conflicts = [];
  const keys = Array.from(index.keys()).sort((a, b) => a - b);
  for (const key of keys) {
    const day = index.get(key).filter(blocks).map(occ => ({ occ, ...interval(occ) })).sort((x, y) => x.start - y.start);
    for (let i = 0; i < day.length; i += 1) {
      for (let j = i + 1; j < day.length && day[j].start < day[i].end; j += 1) {
        const overlap = Math.min(day[i].end, day[j].end) - day[j].start;
        if (overlap > 0) {
          conflicts.push({ a: day[i].occ, b: day[j].occ, overlapMinutes: Math.round(overlap / 60000), day: key });
        }
      }
    }
  }
  return conflicts;
}

/** Ids of occurrences (occurrenceKey) involved in at least one conflict. */
export function conflictKeySet(conflicts = []) {
  const keys = new Set();
  for (const conflict of conflicts) {
    keys.add(conflict.a.occurrenceKey);
    keys.add(conflict.b.occurrenceKey);
  }
  return keys;
}

/**
 * For a proposed slot, the conflicting events and alternative slots: same day
 * first, then the next days.
 */
export function analyzeSlot(events = [], { start, durationMinutes = 60, excludeId, title, category, now = new Date(), lookaheadDays = 3, dayStartMinutes, dayEndMinutes } = {}) {
  const conflicts = findConflicts(events, start, durationMinutes, { excludeId });
  if (!conflicts.length) return { conflicts, alternatives: [] };

  const alternatives = [];
  for (let offset = 0; offset <= lookaheadDays && alternatives.length < 3; offset += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    const slots = suggestTimeSlots(events, {
      date: day, durationMinutes, excludeId, title, category, now, limit: 3 - alternatives.length,
      ...(dayStartMinutes !== undefined && { dayStartMinutes }),
      ...(dayEndMinutes !== undefined && { dayEndMinutes }),
    });
    for (const slot of slots) {
      const slotStart = new Date(day);
      slotStart.setHours(Math.floor(slot.startMinutes / 60), slot.startMinutes % 60, 0, 0);
      alternatives.push({ ...slot, start: slotStart, sameDay: offset === 0 });
    }
  }
  return { conflicts, alternatives };
}

function minutesToLabel(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Free windows over the next days within working hours, for sharing
 * availability or picking a meeting time.
 */
export function findFreeWindows(events = [], {
  from = new Date(),
  days = 5,
  dayStartMinutes = 9 * 60,
  dayEndMinutes = 18 * 60,
  minMinutes = 30,
  workingDays = [1, 2, 3, 4, 5],
} = {}) {
  const result = [];
  let daysVisited = 0;
  // One pass over the events for the whole range instead of one per day.
  const index = buildOccurrenceIndex(events, from, new Date(from.getFullYear(), from.getMonth(), from.getDate() + days * 3));
  for (let offset = 0; daysVisited < days && offset < days * 3; offset += 1) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
    if (!workingDays.includes(day.getDay())) continue;
    daysVisited += 1;

    let cursor = dayStartMinutes;
    if (offset === 0) {
      const nowMinutes = from.getHours() * 60 + from.getMinutes();
      cursor = Math.max(cursor, Math.ceil(nowMinutes / 15) * 15);
    }
    const windows = [];
    for (const busy of getBusyIntervals(events, day, { occurrences: index.get(toDayKey(day)) || [] })) {
      if (busy.end <= cursor) continue;
      if (busy.start >= dayEndMinutes) break;
      if (busy.start - cursor >= minMinutes) windows.push([cursor, busy.start]);
      cursor = Math.max(cursor, busy.end);
    }
    if (dayEndMinutes - cursor >= minMinutes) windows.push([cursor, dayEndMinutes]);

    for (const [startMinutes, endMinutes] of windows) {
      const start = new Date(day);
      start.setHours(Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);
      const end = new Date(day);
      end.setHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0);
      result.push({ start, end, minutes: endMinutes - startMinutes, label: `${minutesToLabel(startMinutes)}–${minutesToLabel(endMinutes)}` });
    }
  }
  return result;
}

/** Plain-text availability, ready to paste in an email (no event detail leaks). */
export function formatAvailabilityText(windows = [], { locale = 'fr-FR' } = {}) {
  if (!windows.length) return 'Aucune disponibilité sur la période.';
  const byDay = new Map();
  for (const window of windows) {
    const key = toDayKey(window.start);
    if (!byDay.has(key)) byDay.set(key, { date: window.start, labels: [] });
    byDay.get(key).labels.push(window.label);
  }
  const lines = ['Mes disponibilités :'];
  for (const { date, labels } of byDay.values()) {
    const day = date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    lines.push(`• ${day.charAt(0).toUpperCase()}${day.slice(1)} : ${labels.join(', ')}`);
  }
  return lines.join('\n');
}
