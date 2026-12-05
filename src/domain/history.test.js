import { describe, expect, it } from 'vitest';
import { applyChanges, createHistory, deserializeHistory, diffEventLists, recordHistory, redo, serializeHistory, undo } from './history';

const a = { id: 'a', title: 'A' };
const b = { id: 'b', title: 'B' };

describe('history', () => {
  it('diffs creations, updates and deletions by id', () => {
    const changes = diffEventLists([a, b], [{ ...a, title: 'A2' }, { id: 'c', title: 'C' }]);
    expect(changes).toHaveLength(3);
    expect(changes.find(change => change.id === 'b').after).toBeNull();
    expect(changes.find(change => change.id === 'c').before).toBeNull();
  });

  it('ignores bookkeeping-only changes', () => {
    expect(diffEventLists([a], [{ ...a, notifiedOccurrences: { x: 'final' } }])).toEqual([]);
  });

  it('undoes and redoes without touching unrelated concurrent changes', () => {
    let history = createHistory();
    const edited = { ...a, title: 'Edited' };
    history = recordHistory(history, { previous: [a, b], next: [edited, b] });
    // A background sync changed B meanwhile.
    const synced = [edited, { ...b, title: 'B from sync' }];
    const undone = undo(history, synced);
    expect(undone.events.map(e => e.title)).toEqual(['A', 'B from sync']);
    const redone = redo(undone.history, undone.events);
    expect(redone.events.map(e => e.title)).toEqual(['Edited', 'B from sync']);
  });

  it('restores deleted events and removes created ones', () => {
    const changes = diffEventLists([a], [{ id: 'c', title: 'C' }]);
    expect(applyChanges([{ id: 'c', title: 'C' }], changes, 'before')).toEqual([a]);
  });

  it('round-trips through serialisation', () => {
    const history = recordHistory(createHistory(), { previous: [], next: [a] });
    const restored = deserializeHistory(JSON.parse(JSON.stringify(serializeHistory(history))));
    expect(restored.past).toHaveLength(1);
    expect(restored.past[0].label).toContain('Création');
  });
});
