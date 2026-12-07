/**
 * Undo/redo and modification history for calendar data.
 *
 * Entries store per-id diffs (`before`/`after` snapshots of the touched events
 * only), not whole lists, so the history stays small and undoing an edit never
 * rolls back unrelated changes made since (ICS syncs, reminder marks...).
 */

export const HISTORY_LIMIT = 100;
export const HISTORY_FILE = 'history.json';

// Bookkeeping fields written by background work: never worth an undo step.
const VOLATILE_FIELDS = new Set(['notifiedOccurrences', 'lastSyncedAt', 'caldavEtag', 'caldavSyncedAt', 'caldav']);

// Undo restores what the user changed, but keeps the live sync bookkeeping
// (server ETag, reminder marks) of the current copy.
function withLiveVolatile(target, current) {
  if (!current) return target;
  const merged = { ...target };
  for (const key of VOLATILE_FIELDS) {
    if (key in current) merged[key] = current[key];
  }
  return merged;
}

function stableComparable(event) {
  if (!event) return null;
  const copy = {};
  for (const key of Object.keys(event).sort()) {
    if (!VOLATILE_FIELDS.has(key)) copy[key] = event[key];
  }
  return JSON.stringify(copy);
}

/**
 * Diff between two event lists, keyed by id. Returns `[{ id, before, after }]`
 * where `before`/`after` are null for creations/deletions.
 */
export function diffEventLists(previous = [], next = []) {
  const before = new Map(previous.map(event => [event.id, event]));
  const after = new Map(next.map(event => [event.id, event]));
  const changes = [];

  for (const [id, prevEvent] of before) {
    const nextEvent = after.get(id);
    if (nextEvent === prevEvent) continue;
    if (!nextEvent) {
      changes.push({ id, before: prevEvent, after: null });
      continue;
    }
    if (stableComparable(prevEvent) !== stableComparable(nextEvent)) {
      changes.push({ id, before: prevEvent, after: nextEvent });
    }
  }
  for (const [id, nextEvent] of after) {
    if (!before.has(id)) changes.push({ id, before: null, after: nextEvent });
  }
  return changes;
}

function summarize(changes) {
  const created = changes.filter(change => !change.before).length;
  const deleted = changes.filter(change => !change.after).length;
  const updated = changes.length - created - deleted;
  return { created, deleted, updated };
}

export function describeChanges(changes = []) {
  const { created, deleted, updated } = summarize(changes);
  if (changes.length === 1) {
    const change = changes[0];
    const title = (change.after || change.before)?.title || 'Sans titre';
    if (!change.before) return `Création de « ${title} »`;
    if (!change.after) return `Suppression de « ${title} »`;
    return `Modification de « ${title} »`;
  }
  const parts = [];
  if (created) parts.push(`${created} créé${created > 1 ? 's' : ''}`);
  if (updated) parts.push(`${updated} modifié${updated > 1 ? 's' : ''}`);
  if (deleted) parts.push(`${deleted} supprimé${deleted > 1 ? 's' : ''}`);
  return `${changes.length} événements : ${parts.join(', ')}`;
}

export function createHistory(entries = []) {
  return {
    past: Array.isArray(entries) ? entries.slice(-HISTORY_LIMIT) : [],
    future: [],
  };
}

/**
 * Records a change. Returns the same history object when nothing changed.
 */
export function recordHistory(history, { label, previous, next, at = Date.now(), source = 'user' }) {
  const changes = diffEventLists(previous, next);
  if (!changes.length) return history;
  const entry = {
    id: `h-${at}-${Math.random().toString(36).slice(2, 7)}`,
    at,
    label: label || describeChanges(changes),
    source,
    changes,
  };
  return {
    past: [...history.past, entry].slice(-HISTORY_LIMIT),
    future: [],
  };
}

/** Applies a list of changes in a direction (`after` → redo, `before` → undo) to the current events. */
export function applyChanges(events = [], changes = [], direction = 'after') {
  const byId = new Map(events.map((event, index) => [event.id, index]));
  const result = events.slice();
  const removed = new Set();
  const appended = [];

  for (const change of changes) {
    const target = direction === 'after' ? change.after : change.before;
    const index = byId.get(change.id);
    if (target) {
      if (index === undefined) appended.push(target);
      else result[index] = withLiveVolatile(target, events[index]);
    } else if (index !== undefined) {
      removed.add(index);
    }
  }

  return [...result.filter((_, index) => !removed.has(index)), ...appended];
}

export function canUndo(history) {
  return Boolean(history?.past?.length);
}

export function canRedo(history) {
  return Boolean(history?.future?.length);
}

export function undo(history, events) {
  if (!canUndo(history)) return null;
  const entry = history.past[history.past.length - 1];
  return {
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
    events: applyChanges(events, entry.changes, 'before'),
    entry,
  };
}

export function redo(history, events) {
  if (!canRedo(history)) return null;
  const [entry, ...rest] = history.future;
  return {
    history: { past: [...history.past, entry], future: rest },
    events: applyChanges(events, entry.changes, 'after'),
    entry,
  };
}

/** Restores the state of the events touched by `entryId` to what they were just before it. */
export function revertEntry(history, events, entryId) {
  const entry = history.past.find(item => item.id === entryId);
  if (!entry) return null;
  return applyChanges(events, entry.changes, 'before');
}

export function serializeHistory(history) {
  return { version: 1, entries: history.past.slice(-HISTORY_LIMIT) };
}

export function deserializeHistory(raw) {
  if (!raw || !Array.isArray(raw.entries)) return createHistory();
  return createHistory(raw.entries.filter(entry => entry && Array.isArray(entry.changes)));
}
