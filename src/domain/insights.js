/**
 * Local time analytics, daily briefing and weekly review.
 * Everything is computed on-device from events, tasks and the focus log.
 */
import { buildOccurrenceIndex, toDayKey } from './events';
import { detectConflicts } from './availability';
import { findFreeWindows } from './availability';
import { resolveEventProfile } from './profiles';
import { getDepartureTime } from './travel';
import { groupTasks, isOverdue } from './tasks';

const DAY_MS = 86400000;
const WEEKDAY_LABELS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

export function startOfWeek(date) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = (day.getDay() + 6) % 7; // Monday first
  day.setDate(day.getDate() - diff);
  return day;
}

function occurrencesBetween(events, start, end) {
  const index = buildOccurrenceIndex(events, start, new Date(end.getTime() - 1));
  const list = [];
  for (const key of index.keys()) list.push(...index.get(key));
  return list.filter(occ => {
    const time = new Date(occ.date).getTime();
    return time >= start.getTime() && time < end.getTime();
  });
}

function minutesOf(occ) {
  if (occ.allDay) return 0;
  return Math.max(0, Number(occ.durationMinutes) || 60);
}

/**
 * Aggregates for [start, end):
 *  totals by category/profile/weekday, hour heatmap (weekday × hour, minutes),
 *  focus minutes, meetings count, back-to-back transitions, fragmented gaps,
 *  the longest free stretch in working hours, busiest day.
 */
export function computeTimeAnalytics({ events = [], focusLog = [], tasks = [], start, end, profiles = [], workHours = { start: '09:00', end: '18:00' } } = {}) {
  const occurrences = occurrencesBetween(events, start, end).filter(occ => !occ.allDay);
  const byCategory = new Map();
  const byProfile = new Map();
  const byWeekday = new Array(7).fill(0);
  const heatmap = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const byDay = new Map();
  let totalMinutes = 0;

  for (const occ of occurrences) {
    const minutes = minutesOf(occ);
    const startDate = new Date(occ.date);
    totalMinutes += minutes;
    byCategory.set(occ.category, (byCategory.get(occ.category) || 0) + minutes);
    const profile = resolveEventProfile(occ, profiles) || 'none';
    byProfile.set(profile, (byProfile.get(profile) || 0) + minutes);
    byWeekday[startDate.getDay()] += minutes;
    const key = toDayKey(startDate);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push({ start: startDate.getTime(), end: startDate.getTime() + minutes * 60000 });

    // Spread minutes over the hour cells they cover.
    let cursor = startDate.getHours() * 60 + startDate.getMinutes();
    let left = minutes;
    while (left > 0 && cursor < 24 * 60) {
      const hour = Math.floor(cursor / 60);
      const chunk = Math.min(left, (hour + 1) * 60 - cursor);
      heatmap[startDate.getDay()][hour] += chunk;
      cursor += chunk;
      left -= chunk;
    }
  }

  let backToBack = 0;
  let fragmentedGaps = 0;
  for (const intervals of byDay.values()) {
    intervals.sort((a, b) => a.start - b.start);
    for (let i = 1; i < intervals.length; i += 1) {
      const gap = (intervals[i].start - intervals[i - 1].end) / 60000;
      if (gap <= 5 && gap >= 0) backToBack += 1;
      else if (gap > 5 && gap < 30) fragmentedGaps += 1;
    }
  }

  let busiestDay = null;
  for (const [key, intervals] of byDay) {
    const minutes = intervals.reduce((sum, item) => sum + (item.end - item.start) / 60000, 0);
    if (!busiestDay || minutes > busiestDay.minutes) busiestDay = { key, minutes, date: new Date(intervals[0].start) };
  }

  const focusEntries = focusLog.filter(entry => {
    const time = new Date(entry.start).getTime();
    return time >= start.getTime() && time < end.getTime();
  });
  const focusMinutes = focusEntries.reduce((sum, entry) => sum + (Number(entry.focusMinutes) || 0), 0);

  const completedTasks = tasks.filter(task => task.done && task.doneAt
    && new Date(task.doneAt) >= start && new Date(task.doneAt) < end);

  const [whStart] = workHours.start.split(':').map(Number);
  const [whEnd] = workHours.end.split(':').map(Number);
  const days = Math.max(1, Math.round((end - start) / DAY_MS));
  const windows = findFreeWindows(events, {
    from: start, days, dayStartMinutes: whStart * 60, dayEndMinutes: whEnd * 60, minMinutes: 30,
    workingDays: [0, 1, 2, 3, 4, 5, 6],
  }).filter(window => window.end <= end);
  const longestFree = windows.reduce((best, window) => (!best || window.minutes > best.minutes ? window : best), null);
  const deepWorkWindows = windows.filter(window => window.minutes >= 90).length;

  const sortDesc = (map) => Array.from(map.entries()).map(([key, minutes]) => ({ key, minutes })).sort((a, b) => b.minutes - a.minutes);

  return {
    start,
    end,
    eventCount: occurrences.length,
    totalMinutes,
    byCategory: sortDesc(byCategory),
    byProfile: sortDesc(byProfile),
    byWeekday: byWeekday.map((minutes, day) => ({ day, label: WEEKDAY_LABELS[day], minutes })),
    heatmap,
    backToBack,
    fragmentedGaps,
    busiestDay,
    focusMinutes,
    focusSessions: focusEntries.length,
    completedTasks: completedTasks.length,
    longestFree,
    deepWorkWindows,
  };
}

function percentChange(current, previous) {
  if (!previous) return current ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

export function formatMinutes(minutes) {
  const value = Math.round(minutes);
  if (value < 60) return `${value} min`;
  const h = Math.floor(value / 60);
  const m = value % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

/**
 * Weekly review: this week vs the previous one, plus plain-language
 * observations and suggestions derived from the numbers.
 */
export function buildWeeklyReview({ events = [], tasks = [], focusLog = [], now = new Date(), profiles = [], workHours, categoryLegend = {} } = {}) {
  const weekStart = startOfWeek(now);
  const weekEnd = new Date(weekStart.getTime() + 7 * DAY_MS);
  const previousStart = new Date(weekStart.getTime() - 7 * DAY_MS);
  const current = computeTimeAnalytics({ events, tasks, focusLog, start: weekStart, end: weekEnd, profiles, workHours });
  const previous = computeTimeAnalytics({ events, tasks, focusLog, start: previousStart, end: weekStart, profiles, workHours });
  const nextWeek = computeTimeAnalytics({ events, tasks, focusLog, start: weekEnd, end: new Date(weekEnd.getTime() + 7 * DAY_MS), profiles, workHours });

  const observations = [];
  const scheduledDelta = percentChange(current.totalMinutes, previous.totalMinutes);
  if (scheduledDelta !== null && Math.abs(scheduledDelta) >= 15) {
    observations.push(scheduledDelta > 0
      ? `Semaine plus chargée : +${scheduledDelta} % de temps planifié par rapport à la précédente.`
      : `Semaine plus légère : ${scheduledDelta} % de temps planifié par rapport à la précédente.`);
  }
  const topCategory = current.byCategory[0];
  if (topCategory && current.totalMinutes) {
    const label = categoryLegend[topCategory.key]?.label || topCategory.key;
    observations.push(`« ${label} » occupe ${Math.round((topCategory.minutes / current.totalMinutes) * 100)} % de votre temps planifié.`);
  }
  if (current.focusMinutes) observations.push(`${formatMinutes(current.focusMinutes)} de concentration en ${current.focusSessions} session${current.focusSessions > 1 ? 's' : ''}.`);
  if (current.completedTasks) observations.push(`${current.completedTasks} tâche${current.completedTasks > 1 ? 's' : ''} terminée${current.completedTasks > 1 ? 's' : ''}.`);

  const suggestions = [];
  if (current.backToBack >= 4) suggestions.push('Beaucoup d’enchaînements sans pause : gardez 10 minutes entre deux rendez-vous.');
  if (current.fragmentedGaps >= 4) suggestions.push('Plusieurs trous de moins de 30 min : regroupez les réunions pour libérer des plages longues.');
  if (nextWeek.deepWorkWindows < 3) suggestions.push('Peu de plages de 90 min libres la semaine prochaine : réservez du temps de concentration dès maintenant.');
  const open = tasks.filter(task => !task.done);
  const overdue = open.filter(task => isOverdue(task, now));
  if (overdue.length) suggestions.push(`${overdue.length} tâche${overdue.length > 1 ? 's' : ''} en retard : replanifiez-les ou retirez-les.`);
  const unscheduled = open.filter(task => !task.scheduledEventId && task.priority >= 2);
  if (unscheduled.length) suggestions.push(`${unscheduled.length} tâche${unscheduled.length > 1 ? 's' : ''} prioritaire${unscheduled.length > 1 ? 's' : ''} sans créneau : utilisez la planification automatique.`);

  return {
    weekStart,
    weekEnd,
    current,
    previous,
    nextWeek,
    deltas: {
      scheduled: scheduledDelta,
      focus: percentChange(current.focusMinutes, previous.focusMinutes),
      tasks: percentChange(current.completedTasks, previous.completedTasks),
    },
    observations,
    suggestions,
  };
}

/**
 * Morning briefing for `now`'s day: agenda, first commitment, departures,
 * conflicts, due tasks and the best free block for focused work.
 */
export function buildDailyBriefing({ events = [], tasks = [], now = new Date(), travel, workHours = { start: '09:00', end: '18:00' } } = {}) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  const index = buildOccurrenceIndex(events, dayStart, dayStart);
  const today = (index.get(toDayKey(dayStart)) || []).slice().sort((a, b) => new Date(a.date) - new Date(b.date));
  const timed = today.filter(occ => !occ.allDay);
  const allDay = today.filter(occ => occ.allDay);
  const upcoming = timed.filter(occ => new Date(occ.date).getTime() + minutesOf(occ) * 60000 > now.getTime());
  const next = upcoming.find(occ => new Date(occ.date) >= now) || null;
  const current = upcoming.find(occ => new Date(occ.date) <= now) || null;
  const busyMinutes = timed.reduce((sum, occ) => sum + minutesOf(occ), 0);

  const departures = upcoming
    .map(occ => ({ occ, departure: getDepartureTime(occ, now, travel) }))
    .filter(item => item.departure && item.departure.occurrence < dayEnd)
    .map(item => ({ event: item.occ, leaveAt: item.departure.leaveAt, travelMinutes: item.departure.travelMinutes }));

  const conflicts = detectConflicts(events, dayStart, dayStart);
  const grouped = groupTasks(tasks, now);
  const [whStartH, whStartM] = workHours.start.split(':').map(Number);
  const [whEndH, whEndM] = workHours.end.split(':').map(Number);
  const freeWindows = findFreeWindows(events, {
    from: now, days: 1, dayStartMinutes: whStartH * 60 + whStartM, dayEndMinutes: whEndH * 60 + whEndM,
    minMinutes: 30, workingDays: [0, 1, 2, 3, 4, 5, 6],
  }).filter(window => window.start < dayEnd);
  const focusWindow = freeWindows.reduce((best, window) => (!best || window.minutes > best.minutes ? window : best), null);

  const hour = now.getHours();
  const greeting = hour < 5 ? 'Bonne nuit' : hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  const lines = [];
  if (!timed.length && !allDay.length) lines.push('Rien au programme aujourd’hui.');
  else lines.push(`${timed.length} événement${timed.length > 1 ? 's' : ''} planifié${timed.length > 1 ? 's' : ''} (${formatMinutes(busyMinutes)})${allDay.length ? ` et ${allDay.length} sur la journée` : ''}.`);
  if (conflicts.length) lines.push(`${conflicts.length} chevauchement${conflicts.length > 1 ? 's' : ''} à résoudre.`);
  if (grouped.overdue.length) lines.push(`${grouped.overdue.length} tâche${grouped.overdue.length > 1 ? 's' : ''} en retard.`);
  if (grouped.today.length) lines.push(`${grouped.today.length} tâche${grouped.today.length > 1 ? 's' : ''} à rendre aujourd’hui.`);
  if (focusWindow && focusWindow.minutes >= 60) lines.push(`Meilleure plage pour vous concentrer : ${focusWindow.label}.`);

  return {
    greeting,
    date: dayStart,
    events: today,
    timed,
    allDay,
    next,
    current,
    busyMinutes,
    departures,
    conflicts,
    overdueTasks: grouped.overdue,
    dueTodayTasks: grouped.today,
    freeWindows,
    focusWindow,
    summary: lines.join(' '),
  };
}
