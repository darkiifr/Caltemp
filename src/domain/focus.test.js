import { describe, expect, it } from 'vitest';
import { createFocusSession, finishFocusSession, focusStateAt, pauseFocusSession, resumeFocusSession, skipFocusPhase } from './focus';

const t0 = new Date(2026, 11, 7, 9, 0);
const plus = (minutes) => new Date(t0.getTime() + minutes * 60000);

describe('focus sessions', () => {
  it('cycles pomodoro phases from the clock', () => {
    const session = createFocusSession({ now: t0, settings: { workMinutes: 25, breakMinutes: 5, longBreakMinutes: 15, cyclesBeforeLongBreak: 2 } });
    expect(focusStateAt(session, plus(10)).phase).toBe('work');
    expect(focusStateAt(session, plus(27))).toMatchObject({ phase: 'break', cycle: 1 });
    expect(focusStateAt(session, plus(31))).toMatchObject({ phase: 'work', cycle: 2 });
    expect(focusStateAt(session, plus(56))).toMatchObject({ phase: 'long-break', cycle: 2 });
  });

  it('does not count paused time', () => {
    let session = createFocusSession({ now: t0 });
    session = pauseFocusSession(session, plus(10));
    session = resumeFocusSession(session, plus(40));
    const state = focusStateAt(session, plus(45));
    expect(state.phase).toBe('work');
    expect(Math.round(state.workMs / 60000)).toBe(15);
  });

  it('skips to the next phase and logs focused minutes only', () => {
    const session = skipFocusPhase(createFocusSession({ now: t0 }), plus(5));
    expect(focusStateAt(session, plus(5)).phase).toBe('break');
    const plain = createFocusSession({ mode: 'focus', durationMinutes: 50, now: t0 });
    expect(focusStateAt(plain, plus(60)).done).toBe(true);
    expect(finishFocusSession(plain, plus(30)).focusMinutes).toBe(30);
  });
});
