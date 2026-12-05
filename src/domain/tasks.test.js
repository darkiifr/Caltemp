import { describe, expect, it } from 'vitest';
import { buildTaskBlockEvent, groupTasks, normalizeTask, planTaskBlocks, reconcileTaskBlocks, sortTasks } from './tasks';

// Monday 7 December 2026, 08:00.
const now = new Date(2026, 11, 7, 8, 0);
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).toISOString();

describe('tasks', () => {
  it('sorts by urgency: overdue and high priority first, done last', () => {
    const tasks = [
      normalizeTask({ id: 'low', priority: 1, createdAt: at(1, 9) }),
      normalizeTask({ id: 'done', priority: 3, done: true }),
      normalizeTask({ id: 'late', priority: 0, dueDate: at(6, 9), createdAt: at(1, 9) }),
      normalizeTask({ id: 'high', priority: 3, createdAt: at(1, 9) }),
    ];
    expect(sortTasks(tasks, now).map(t => t.id)).toEqual(['late', 'high', 'low', 'done']);
    expect(groupTasks(tasks, now).overdue.map(t => t.id)).toEqual(['late']);
  });

  it('places blocks in free time with buffers, before deadlines', () => {
    const events = [{ id: 'm', title: 'Meeting', date: at(7, 9), durationMinutes: 120 }];
    const tasks = [
      normalizeTask({ id: 't1', priority: 3, estimateMinutes: 60 }),
      normalizeTask({ id: 't2', priority: 1, estimateMinutes: 30, dueDate: at(7, 18) }),
    ];
    const { proposals, unscheduled } = planTaskBlocks(tasks, events, { now });
    expect(unscheduled).toEqual([]);
    const t1 = proposals.find(p => p.taskId === 't1');
    const t2 = proposals.find(p => p.taskId === 't2');
    // 09:00–11:00 is busy, +10 min buffer → nothing starts before 11:15.
    expect(t2.start.getTime()).toBe(new Date(2026, 11, 7, 11, 15).getTime());
    // Blocks never overlap each other (buffer included).
    expect(t1.start.getTime()).toBeGreaterThanOrEqual(t2.start.getTime() + 40 * 60000);
    expect(t1.start.getDate()).toBe(7);
  });

  it('reports tasks that cannot fit', () => {
    const tasks = [normalizeTask({ id: 'huge', estimateMinutes: 600, dueDate: at(7, 12) })];
    expect(planTaskBlocks(tasks, [], { now }).unscheduled).toHaveLength(1);
  });

  it('places overdue tasks in the next free slot instead of dropping them', () => {
    const tasks = [normalizeTask({ id: 'late', estimateMinutes: 30, dueDate: new Date(now.getTime() - 86400000).toISOString() })];
    const { proposals, unscheduled } = planTaskBlocks(tasks, [], { now });
    expect(unscheduled).toHaveLength(0);
    expect(proposals[0].taskId).toBe('late');
    expect(proposals[0].start.getTime()).toBeGreaterThan(now.getTime());
  });

  it('links blocks to tasks and unschedules when a block disappears', () => {
    const task = normalizeTask({ id: 't', title: 'Write', estimateMinutes: 45, scheduledEventId: 'e1' });
    expect(buildTaskBlockEvent(task, new Date(at(8, 10)))).toMatchObject({ taskId: 't', durationMinutes: 45, kind: 'task-block' });
    const { tasks, changed } = reconcileTaskBlocks([task], []);
    expect(changed).toBe(true);
    expect(tasks[0].scheduledEventId).toBeNull();
  });
});
