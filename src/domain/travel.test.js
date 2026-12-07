import { describe, expect, it } from 'vitest';
import { buildTravelNotifications, estimateTravelMinutes, getTravelMinutes } from './travel';
import { applyNotificationMarks } from './reminders';

const paris = { lat: 48.8566, lng: 2.3522 };
const laDefense = { lat: 48.8924, lng: 2.2369 };

describe('travel time', () => {
  it('estimates from distance and mode', () => {
    const transit = estimateTravelMinutes(paris, laDefense, 'transit');
    const walk = estimateTravelMinutes(paris, laDefense, 'walk');
    expect(transit).toBeGreaterThan(15);
    expect(walk).toBeGreaterThan(transit);
  });

  it('prefers the manual travel time', () => {
    expect(getTravelMinutes({ travelMinutes: 12, geo: laDefense }, { enabled: true, home: paris, mode: 'walk' })).toBe(12);
    expect(getTravelMinutes({ geo: laDefense }, { enabled: true, home: null })).toBe(0);
  });

  it('notifies once when it is time to leave', () => {
    const start = new Date(2026, 11, 7, 10, 0);
    const events = [{ id: 'e', title: 'Dentiste', date: start.toISOString(), travelMinutes: 30, location: 'Cabinet' }];
    const settings = { enabled: true, leadMinutes: 5 };
    expect(buildTravelNotifications(events, new Date(2026, 11, 7, 9, 20), settings)).toHaveLength(0);
    const due = buildTravelNotifications(events, new Date(2026, 11, 7, 9, 26), settings);
    expect(due).toHaveLength(1);
    expect(due[0].body).toContain('Cabinet');
    const marked = applyNotificationMarks(events, due);
    expect(buildTravelNotifications(marked.events, new Date(2026, 11, 7, 9, 27), settings)).toHaveLength(0);
  });
});
