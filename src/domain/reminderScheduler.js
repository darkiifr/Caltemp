import { getNextOccurrence, normalizeEventCached } from './events';
import { nextDepartureTime } from './travel';

const SHORT_DELAY_MS = 5000;
const VISIBLE_IDLE_DELAY_MS = 30000;
const BACKGROUND_IDLE_DELAY_MS = 60000;
const APPROACHING_WINDOW_MS = 15 * 60 * 1000;

function nextReminderTime(events = [], now = new Date()) {
  let next = null;
  for (const rawEvent of events) {
    const event = normalizeEventCached(rawEvent);
    if (!event.reminder) continue;
    const occurrence = getNextOccurrence(event, now);
    if (!occurrence) continue;
    const time = occurrence.getTime();
    if (time < now.getTime()) continue;
    if (next === null || time < next) next = time;
  }
  return next;
}

export function computeReminderCheckDelay({ events = [], now = new Date(), hidden = false, travel = null } = {}) {
  const reminderTime = nextReminderTime(events, now);
  const departureTime = travel ? nextDepartureTime(events, now, travel) : null;
  const nextTime = [reminderTime, departureTime].filter(value => value !== null).sort((a, b) => a - b)[0] ?? null;
  if (nextTime === null) return hidden ? BACKGROUND_IDLE_DELAY_MS : VISIBLE_IDLE_DELAY_MS;

  const untilNext = nextTime - now.getTime();
  if (untilNext <= APPROACHING_WINDOW_MS) return SHORT_DELAY_MS;

  const idleDelay = hidden ? BACKGROUND_IDLE_DELAY_MS : VISIBLE_IDLE_DELAY_MS;
  return Math.min(idleDelay, Math.max(SHORT_DELAY_MS, untilNext - APPROACHING_WINDOW_MS));
}
