/**
 * Tasks, priorities and intelligent scheduling (time blocking).
 *
 * Tasks live in `tasks.json`. Scheduling a task creates a regular calendar
 * event linked through `taskId`, so time blocks sync, export and remind like
 * any other event, and removing the block simply unschedules the task.
 */
import { getBusyIntervals } from './smartScheduling';
import { buildOccurrenceIndex, toDayKey } from './events';

export const TASKS_FILE = 'tasks.json';

export const PRIORITIES = [
  { value: 0, label: 'Aucune', short: '—' },
  { value: 1, label: 'Basse', short: 'P3' },
  { value: 2, label: 'Moyenne', short: 'P2' },
  { value: 3, label: 'Haute', short: 'P1' },
];

const DAY_MS = 86400000;

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function normalizeTask(task = {}) {
  const priority = Math.max(0, Math.min(3, Math.round(Number(task.priority) || 0)));
  const estimate = Math.round(Number(task.estimateMinutes));
  return {
    id: task.id || makeId(),
    title: String(task.title || '').trim() || 'Nouvelle tâche',
    notes: String(task.notes || ''),
    priority,
    estimateMinutes: Number.isFinite(estimate) && estimate > 0 ? Math.min(estimate, 12 * 60) : 30,
    dueDate: validDate(task.dueDate),
    profile: task.profile || null,
    category: task.category || null,
    tags: Array.isArray(task.tags) ? task.tags.filter(Boolean) : [],
    done: Boolean(task.done),
    doneAt: task.done ? validDate(task.doneAt) || new Date().toISOString() : null,
    createdAt: validDate(task.createdAt) || new Date().toISOString(),
    scheduledEventId: task.scheduledEventId || null,
  };
}

export function normalizeTasks(tasks) {
  return Array.isArray(tasks) ? tasks.map(normalizeTask) : [];
}

/**
 * Urgency score in [0, ~5]: priority plus deadline pressure. Overdue tasks
 * float to the top, then tasks due soon, then by priority and age.
 */
export function taskUrgency(task, now = new Date()) {
  let score = task.priority;
  if (task.dueDate) {
    const hoursLeft = (new Date(task.dueDate) - now) / 3600000;
    if (hoursLeft < 0) score += 3;
    else if (hoursLeft < 24) score += 2;
    else if (hoursLeft < 72) score += 1.2;
    else if (hoursLeft < 24 * 7) score += 0.5;
  }
  const ageDays = (now - new Date(task.createdAt)) / DAY_MS;
  score += Math.min(0.4, Math.max(0, ageDays) / 30);
  return score;
}

export function sortTasks(tasks = [], now = new Date()) {
  return tasks.slice().sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) return new Date(b.doneAt || 0) - new Date(a.doneAt || 0);
    return taskUrgency(b, now) - taskUrgency(a, now)
      || (a.dueDate ? new Date(a.dueDate) : Infinity) - (b.dueDate ? new Date(b.dueDate) : Infinity)
      || new Date(a.createdAt) - new Date(b.createdAt);
  });
}

export function isOverdue(task, now = new Date()) {
  return Boolean(!task.done && task.dueDate && new Date(task.dueDate) < now);
}

export function groupTasks(tasks = [], now = new Date()) {
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const groups = { overdue: [], today: [], upcoming: [], someday: [], done: [] };
  for (const task of sortTasks(tasks, now)) {
    if (task.done) groups.done.push(task);
    else if (isOverdue(task, now)) groups.overdue.push(task);
    else if (task.dueDate && new Date(task.dueDate) < todayEnd) groups.today.push(task);
    else if (task.dueDate) groups.upcoming.push(task);
    else groups.someday.push(task);
  }
  return groups;
}

function dayStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Proposes time blocks for open, unscheduled tasks.
 *
 * Greedy and deterministic: tasks are taken by urgency; each one gets the
 * earliest free window (with a buffer around existing events and previously
 * placed blocks) inside working hours, before its deadline when it has one.
 * High-priority work prefers the morning focus window when available.
 */
export function planTaskBlocks(tasks = [], events = [], {
  now = new Date(),
  horizonDays = 7,
  dayStartMinutes = 9 * 60,
  dayEndMinutes = 18 * 60,
  bufferMinutes = 10,
  stepMinutes = 15,
  workingDays = [1, 2, 3, 4, 5],
  focusWindow = [9 * 60, 12 * 60],
  taskIds = null,
} = {}) {
  const candidates = sortTasks(tasks, now).filter(task => !task.done
    && !task.scheduledEventId
    && (!taskIds || taskIds.includes(task.id)));

  const placedByDay = new Map();
  const proposals = [];
  const unscheduled = [];
  const busyCache = new Map();
  // One expansion of the events for the whole horizon (overdue tasks may look further).
  const first = dayStart(now);
  const index = buildOccurrenceIndex(events, first, new Date(first.getFullYear(), first.getMonth(), first.getDate() + Math.max(horizonDays, 14) + 1));

  const busyFor = (date) => {
    const key = dayStart(date).getTime();
    if (!busyCache.has(key)) {
      const day = dayStart(date);
      const inRange = day >= first && day.getTime() <= first.getTime() + (Math.max(horizonDays, 14) + 1) * 86400000;
      busyCache.set(key, getBusyIntervals(events, date, inRange ? { occurrences: index.get(toDayKey(day)) || [] } : {}));
    }
    return [...busyCache.get(key), ...(placedByDay.get(key) || [])];
  };

  for (const task of candidates) {
    const duration = task.estimateMinutes;
    // An overdue task is placed as soon as possible rather than dropped.
    const due = task.dueDate ? new Date(task.dueDate) : null;
    const deadline = due && due > now ? due : null;
    const overdue = Boolean(due && due <= now);
    let best = null;

    for (let offset = 0; offset < horizonDays && !best; offset += 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const allowWeekend = overdue || (deadline && deadline - day < 2 * DAY_MS);
      if (!workingDays.includes(day.getDay()) && !allowWeekend) continue;
      if (deadline && day > deadline) break;

      const busy = busyFor(day);
      let earliest = dayStartMinutes;
      if (offset === 0) {
        const nowMinutes = now.getHours() * 60 + now.getMinutes() + bufferMinutes;
        earliest = Math.max(earliest, Math.ceil(nowMinutes / stepMinutes) * stepMinutes);
      }

      const fits = (start) => {
        const end = start + duration;
        if (end > dayEndMinutes) return false;
        if (deadline) {
          const blockEnd = new Date(day.getTime() + end * 60000);
          if (blockEnd > deadline) return false;
        }
        return busy.every(interval => end + bufferMinutes <= interval.start || start >= interval.end + bufferMinutes);
      };

      const slots = [];
      for (let start = earliest; start + duration <= dayEndMinutes; start += stepMinutes) {
        if (fits(start)) slots.push(start);
      }
      if (!slots.length) continue;

      let chosen = slots[0];
      if (task.priority >= 3 || (task.priority >= 2 && duration >= 45)) {
        const inFocus = slots.find(start => start >= focusWindow[0] && start + duration <= focusWindow[1]);
        if (inFocus !== undefined) chosen = inFocus;
      }
      best = { day, startMinutes: chosen };
    }

    if (!best) {
      unscheduled.push({
        task,
        reason: deadline
          ? 'Aucun créneau libre assez long avant l’échéance'
          : `Aucun créneau libre de ${duration} min sur ${horizonDays} jour${horizonDays > 1 ? 's' : ''}`,
      });
      continue;
    }

    const key = best.day.getTime();
    const interval = { start: best.startMinutes, end: best.startMinutes + duration, events: [] };
    placedByDay.set(key, [...(placedByDay.get(key) || []), interval]);
    const start = new Date(best.day.getTime());
    start.setHours(Math.floor(best.startMinutes / 60), best.startMinutes % 60, 0, 0);
    proposals.push({ taskId: task.id, task, start, durationMinutes: duration });
  }

  return { proposals, unscheduled };
}

/** The calendar event representing a scheduled task. */
export function buildTaskBlockEvent(task, start, durationMinutes = task.estimateMinutes) {
  return {
    title: task.title,
    date: new Date(start).toISOString(),
    durationMinutes,
    description: task.notes || '',
    category: task.category || 'dev',
    reminder: true,
    taskId: task.id,
    kind: 'task-block',
    ...(task.profile && { profile: task.profile }),
  };
}

/** Keeps tasks and their blocks consistent after events changed (block deleted → task unscheduled). */
export function reconcileTaskBlocks(tasks = [], events = []) {
  const ids = new Set(events.map(event => event.id));
  let changed = false;
  const next = tasks.map(task => {
    if (task.scheduledEventId && !ids.has(task.scheduledEventId)) {
      changed = true;
      return { ...task, scheduledEventId: null };
    }
    return task;
  });
  return { tasks: changed ? next : tasks, changed };
}
