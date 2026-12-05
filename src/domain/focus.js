/**
 * Focus sessions and Pomodoro.
 *
 * A running session is a plain record (start time, accumulated pause time),
 * and the current phase is *derived* from the clock. Nothing ticks in the
 * background: the UI reads `focusStateAt(session, now)` when it renders, so a
 * hidden window costs nothing and a sleeping laptop resumes on the right phase.
 * Leaf module: no imports, read while settings are normalised.
 */

export const FOCUS_FILE = 'focus.json';

export const DEFAULT_FOCUS_SETTINGS = {
  workMinutes: 25,
  breakMinutes: 5,
  longBreakMinutes: 15,
  cyclesBeforeLongBreak: 4,
  ambientSound: 'none', // 'none' | 'rain' | 'brown' | 'cafe'
  ambientVolume: 0.35,
  silenceNotifications: true,
};

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
};

export function normalizeFocusSettings(focus = {}) {
  const merged = { ...DEFAULT_FOCUS_SETTINGS, ...(focus || {}) };
  return {
    workMinutes: clamp(merged.workMinutes, 5, 180, 25),
    breakMinutes: clamp(merged.breakMinutes, 1, 60, 5),
    longBreakMinutes: clamp(merged.longBreakMinutes, 1, 90, 15),
    cyclesBeforeLongBreak: clamp(merged.cyclesBeforeLongBreak, 1, 12, 4),
    ambientSound: ['none', 'rain', 'brown', 'cafe'].includes(merged.ambientSound) ? merged.ambientSound : 'none',
    ambientVolume: Math.max(0, Math.min(1, Number(merged.ambientVolume) || 0)),
    silenceNotifications: merged.silenceNotifications !== false,
  };
}

/**
 * @param {{ mode?: 'pomodoro' | 'focus', label?: string, taskId?: string, eventId?: string, durationMinutes?: number, settings?: object, now?: Date }} options
 */
export function createFocusSession({ mode = 'pomodoro', label = '', taskId = null, eventId = null, durationMinutes, settings = DEFAULT_FOCUS_SETTINGS, now = new Date() } = {}) {
  const config = normalizeFocusSettings(settings);
  return {
    id: `focus-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    mode,
    label: String(label || '').trim(),
    taskId,
    eventId,
    startedAt: now.getTime(),
    pausedAt: null,
    pausedMs: 0,
    workMinutes: mode === 'focus' ? clamp(durationMinutes, 5, 480, 50) : config.workMinutes,
    breakMinutes: config.breakMinutes,
    longBreakMinutes: config.longBreakMinutes,
    cyclesBeforeLongBreak: config.cyclesBeforeLongBreak,
  };
}

function activeElapsed(session, now) {
  const end = session.pausedAt ?? now.getTime();
  return Math.max(0, end - session.startedAt - session.pausedMs);
}

/**
 * Derived state: `{ phase, cycle, remainingMs, phaseMs, progress, workMs, paused, done }`.
 * Pomodoro loops work → break (→ long break every N cycles) until stopped;
 * a plain focus session is one work block then `done`.
 */
export function focusStateAt(session, now = new Date()) {
  const elapsed = activeElapsed(session, now);
  const work = session.workMinutes * 60000;
  const paused = session.pausedAt !== null;

  if (session.mode === 'focus') {
    const remainingMs = Math.max(0, work - elapsed);
    return {
      phase: remainingMs > 0 ? 'work' : 'done',
      cycle: 1,
      remainingMs,
      phaseMs: work,
      progress: Math.min(1, elapsed / work),
      workMs: Math.min(elapsed, work),
      paused,
      done: remainingMs === 0,
    };
  }

  const shortBreak = session.breakMinutes * 60000;
  const longBreak = session.longBreakMinutes * 60000;
  let cursor = 0;
  let cycle = 1;
  let workMs = 0;
  // Bounded loop: a day of pomodoros is a few dozen phases.
  for (let guard = 0; guard < 500; guard += 1) {
    if (elapsed < cursor + work) {
      const into = elapsed - cursor;
      return { phase: 'work', cycle, remainingMs: work - into, phaseMs: work, progress: into / work, workMs: workMs + into, paused, done: false };
    }
    cursor += work;
    workMs += work;
    const isLong = cycle % session.cyclesBeforeLongBreak === 0;
    const pause = isLong ? longBreak : shortBreak;
    if (elapsed < cursor + pause) {
      const into = elapsed - cursor;
      return { phase: isLong ? 'long-break' : 'break', cycle, remainingMs: pause - into, phaseMs: pause, progress: into / pause, workMs, paused, done: false };
    }
    cursor += pause;
    cycle += 1;
  }
  return { phase: 'done', cycle, remainingMs: 0, phaseMs: 0, progress: 1, workMs, paused, done: true };
}

export function pauseFocusSession(session, now = new Date()) {
  if (session.pausedAt !== null) return session;
  return { ...session, pausedAt: now.getTime() };
}

export function resumeFocusSession(session, now = new Date()) {
  if (session.pausedAt === null) return session;
  return { ...session, pausedMs: session.pausedMs + (now.getTime() - session.pausedAt), pausedAt: null };
}

/** Skips to the next phase (end of work → break, end of break → next work block). */
export function skipFocusPhase(session, now = new Date()) {
  const state = focusStateAt(session, now);
  if (state.done) return session;
  // Moving the start back by the remaining time lands exactly on the next phase.
  return { ...session, startedAt: session.startedAt - state.remainingMs };
}

/** Log entry for a finished/stopped session (only focused time counts). */
export function finishFocusSession(session, now = new Date()) {
  const state = focusStateAt(session, now);
  return {
    id: session.id,
    mode: session.mode,
    label: session.label,
    taskId: session.taskId,
    eventId: session.eventId,
    start: new Date(session.startedAt).toISOString(),
    end: now.toISOString(),
    focusMinutes: Math.round(state.workMs / 60000),
    cycles: session.mode === 'pomodoro' ? Math.max(0, state.cycle - (state.phase === 'work' ? 1 : 0)) : (state.done ? 1 : 0),
    completed: state.done || (session.mode === 'pomodoro' && state.cycle > 1),
  };
}

export function normalizeFocusLog(raw) {
  const entries = Array.isArray(raw?.entries) ? raw.entries : Array.isArray(raw) ? raw : [];
  return entries
    .filter(entry => entry && entry.start && Number.isFinite(Number(entry.focusMinutes)))
    // Keep a year of history; older entries are not used by insights.
    .filter(entry => Date.now() - new Date(entry.start).getTime() < 366 * 86400000);
}

export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
