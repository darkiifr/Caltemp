/**
 * Travel-time reminders.
 *
 * Travel time comes from the event (`travelMinutes`, typed by the user or by
 * quick capture) or, when the user saved a home position and the event has
 * coordinates, from a local distance estimate. No routing service is called:
 * nothing about the user's whereabouts leaves the machine.
 */
import { getNextOccurrence, normalizeEventCached } from './events';
import { isSnoozed } from './reminders';
import { DEFAULT_TRAVEL_SETTINGS, TRAVEL_MODES, normalizeTravelSettings } from './travelSettings';

export { TRAVEL_MODES, DEFAULT_TRAVEL_SETTINGS, normalizeTravelSettings } from './travelSettings';

// Straight-line distances underestimate real routes.
const DETOUR_FACTOR = 1.3;

export function haversineKm(a, b) {
  const toRad = (value) => value * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimateTravelMinutes(from, to, mode = 'transit') {
  if (!from || !to) return null;
  const profile = TRAVEL_MODES[mode] || TRAVEL_MODES.transit;
  const km = haversineKm(from, to) * DETOUR_FACTOR;
  if (km < 0.2) return 0;
  const minutes = (km / profile.kmh) * 60 + profile.overheadMinutes;
  return Math.max(5, Math.round(minutes / 5) * 5);
}

/** Travel minutes for an event, or 0 when none applies. */
export function getTravelMinutes(event, travelSettings = DEFAULT_TRAVEL_SETTINGS) {
  const manual = Number(event?.travelMinutes);
  if (Number.isFinite(manual) && manual > 0) return Math.round(manual);
  if (!travelSettings?.enabled || !travelSettings.home || !event?.geo) return 0;
  return estimateTravelMinutes(travelSettings.home, event.geo, event.travelMode || travelSettings.mode) || 0;
}

/** When to leave for the next occurrence: `{ leaveAt, occurrence, travelMinutes }` or null. */
export function getDepartureTime(event, now = new Date(), travelSettings = DEFAULT_TRAVEL_SETTINGS) {
  const travelMinutes = getTravelMinutes(event, travelSettings);
  if (!travelMinutes || event.allDay) return null;
  const occurrence = getNextOccurrence(event, new Date(now.getTime() - 10 * 60000));
  if (!occurrence) return null;
  const lead = Number(travelSettings?.leadMinutes) || 0;
  return {
    occurrence,
    travelMinutes,
    leaveAt: new Date(occurrence.getTime() - (travelMinutes + lead) * 60000),
  };
}

/**
 * "Leave now" notifications, in the same shape as `buildReminderNotifications`
 * so they share the toast, snooze and marking pipeline.
 */
export function buildTravelNotifications(events = [], now = new Date(), travelSettings = DEFAULT_TRAVEL_SETTINGS) {
  const settings = normalizeTravelSettings(travelSettings);
  if (!settings.enabled) return [];
  const notifications = [];

  for (const rawEvent of events) {
    const event = normalizeEventCached(rawEvent);
    const departure = getDepartureTime(event, now, settings);
    if (!departure) continue;
    const occurrenceKey = `${event.id}:${departure.occurrence.getTime()}`;
    const markKey = `${occurrenceKey}:leave`;
    if (event.notifiedOccurrences?.[markKey]) continue;
    if (isSnoozed(event, occurrenceKey, now)) continue;
    const untilLeave = departure.leaveAt - now;
    // Window: from the departure time until the event starts.
    if (untilLeave > 0 || departure.occurrence <= now) continue;

    const where = event.location ? ` pour ${event.location}` : '';
    notifications.push({
      title: 'Il est temps de partir',
      body: `${event.title}${where} · ${departure.travelMinutes} min de trajet`,
      type: 'reminder',
      items: [{ event, occurrence: departure.occurrence, occurrenceKey: markKey, phase: 'leave' }],
    });
  }
  return notifications;
}

/** Earliest upcoming departure time across events (for the reminder scheduler). */
export function nextDepartureTime(events = [], now = new Date(), travelSettings = DEFAULT_TRAVEL_SETTINGS) {
  const settings = normalizeTravelSettings(travelSettings);
  if (!settings.enabled) return null;
  let next = null;
  for (const rawEvent of events) {
    const event = normalizeEventCached(rawEvent);
    const departure = getDepartureTime(event, now, settings);
    if (!departure) continue;
    const time = departure.leaveAt.getTime();
    if (time < now.getTime()) continue;
    if (next === null || time < next) next = time;
  }
  return next;
}
