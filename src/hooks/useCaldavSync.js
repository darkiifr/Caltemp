import { useCallback, useEffect, useRef } from 'react';
import { CALDAV_STATE_FILE, caldavSyncMessage, isCaldavDirty, tombstoneFor } from '../domain/caldavState';

// The sync engine (XML, ICS parser and writer) loads only once an account syncs.
const loadCaldav = () => import('../services/caldav');
import { caldavSecretKey, getSecret } from '../services/secrets';
import { CALDAV_SYNC_STATE_FIELDS, normalizeCaldavAccounts } from '../domain/caldavAccounts';
import { normalizeEvent, normalizeSettings } from '../domain/events';
import { usePersistentJson } from './usePersistentJson';

const MIN_DELAY = 30 * 1000;
const HIDDEN_MIN_DELAY = 5 * 60 * 1000;
const PUSH_DEBOUNCE = 4000;

/**
 * Merges a sync result computed on `snapshot` into `latest`: only events the
 * sync touched are taken, and an event the user edited meanwhile keeps the
 * user's copy (it stays dirty and is pushed on the next run).
 */
export function mergeSyncedEvents(snapshot, synced, latest) {
  const before = new Map(snapshot.map(event => [event.id, event]));
  const after = new Map(synced.map(event => [event.id, event]));
  const current = new Map(latest.map(event => [event.id, event]));
  let changed = false;
  const result = [];
  for (const event of latest) {
    const original = before.get(event.id);
    if (original && original !== event) { result.push(event); continue; } // edited meanwhile
    if (!original) { result.push(event); continue; } // created meanwhile
    if (!after.has(event.id)) { changed = true; continue; } // deleted by the sync
    const next = after.get(event.id);
    if (next !== event) changed = true;
    result.push(next);
  }
  for (const [id, event] of after) {
    if (!before.has(id) && !current.has(id)) {
      result.push(event);
      changed = true;
    }
  }
  return changed ? result : latest;
}

export function useCaldavSync({ isLoaded, events, eventsRef, settingsRef, commitEvents, persistSettings, notify, getFetcher }) {
  const [, updateState, { ref: stateRef, loaded: stateLoaded }] = usePersistentJson(CALDAV_STATE_FILE, {
    initial: { tombstones: [] },
    deserialize: (raw) => ({ tombstones: Array.isArray(raw?.tombstones) ? raw.tombstones : [] }),
  });
  const queueRef = useRef(Promise.resolve());
  const timerRef = useRef(null);
  const pushTimerRef = useRef(null);

  const patchAccount = useCallback(async (accountId, patch) => {
    const accounts = normalizeCaldavAccounts(settingsRef.current.caldavAccounts);
    if (!accounts.some(account => account.id === accountId)) return;
    await persistSettings(normalizeSettings({
      ...settingsRef.current,
      caldavAccounts: accounts.map(account => (account.id === accountId ? { ...account, ...patch } : account)),
    }));
  }, [persistSettings, settingsRef]);

  const syncAccount = useCallback((accountId, { force = false, silent = true } = {}) => {
    const task = queueRef.current.then(async () => {
      const account = normalizeCaldavAccounts(settingsRef.current.caldavAccounts).find(item => item.id === accountId);
      if (!account || !account.enabled) return null;
      const fetcher = getFetcher();
      if (!fetcher) return null;
      const password = await getSecret(caldavSecretKey(account.id));
      if (!password) {
        await patchAccount(account.id, { status: 'error', lastError: 'Mot de passe introuvable : reconnectez le compte.' });
        return null;
      }
      const snapshot = eventsRef.current;
      try {
        const { syncCaldavAccount } = await loadCaldav();
        const result = await syncCaldavAccount({
          account,
          password,
          events: snapshot,
          tombstones: stateRef.current.tombstones,
          fetcher,
          force,
          normalize: (event) => normalizeEvent(event, settingsRef.current),
        });
        if (result.changed) {
          const merged = mergeSyncedEvents(snapshot, result.events, eventsRef.current);
          if (merged !== eventsRef.current) await commitEvents(merged);
        }
        updateState({ tombstones: result.tombstones });
        const syncState = Object.fromEntries(CALDAV_SYNC_STATE_FIELDS.map(field => [field, result.account[field]]));
        await patchAccount(account.id, syncState);
        if (!silent) notify('CalDAV', `${account.label} : ${caldavSyncMessage(result.stats)}`, 'success');
        return result;
      } catch (error) {
        console.error('CalDAV sync failed:', error);
        await patchAccount(account.id, { status: 'error', lastError: error.message || String(error), lastSyncAt: new Date().toISOString() });
        if (!silent) notify('CalDAV', `${account.label} : ${error.message || 'échec de la synchronisation'}`, 'error');
        return null;
      }
    });
    queueRef.current = task.catch(() => {});
    return task;
  }, [commitEvents, eventsRef, getFetcher, notify, patchAccount, settingsRef, stateRef, updateState]);

  const syncDue = useCallback(async ({ force = false } = {}) => {
    const now = Date.now();
    const accounts = normalizeCaldavAccounts(settingsRef.current.caldavAccounts).filter(account => account.enabled && account.calendarUrl);
    for (const account of accounts) {
      const due = force || !account.lastSyncAt
        || now - new Date(account.lastSyncAt).getTime() >= account.syncIntervalMinutes * 60000;
      if (due) await syncAccount(account.id, { force: false });
    }
  }, [settingsRef, syncAccount]);

  // Background schedule: each account on its own interval, slower when hidden.
  useEffect(() => {
    if (!isLoaded || !stateLoaded) return undefined;
    let disposed = false;
    const schedule = () => {
      clearTimeout(timerRef.current);
      if (disposed) return;
      const accounts = normalizeCaldavAccounts(settingsRef.current.caldavAccounts).filter(account => account.enabled && account.calendarUrl);
      if (!accounts.length) {
        timerRef.current = setTimeout(schedule, 10 * 60 * 1000);
        return;
      }
      const now = Date.now();
      const next = Math.min(...accounts.map(account => (account.lastSyncAt ? new Date(account.lastSyncAt).getTime() : 0) + account.syncIntervalMinutes * 60000 - now));
      const delay = Math.max(document.hidden ? HIDDEN_MIN_DELAY : MIN_DELAY, next);
      timerRef.current = setTimeout(() => syncDue().finally(schedule), delay);
    };
    const pullForward = () => {
      if (document.hidden || !navigator.onLine) return;
      syncDue().finally(schedule);
    };
    syncDue().finally(schedule);
    window.addEventListener('focus', pullForward);
    window.addEventListener('online', pullForward);
    return () => {
      disposed = true;
      clearTimeout(timerRef.current);
      window.removeEventListener('focus', pullForward);
      window.removeEventListener('online', pullForward);
    };
  }, [isLoaded, settingsRef, stateLoaded, syncDue]);

  // Local edits to CalDAV events are pushed shortly after they happen.
  useEffect(() => {
    if (!isLoaded || !stateLoaded) return undefined;
    const dirtyAccounts = new Set(events.filter(isCaldavDirty).map(event => event.caldav.accountId));
    stateRef.current.tombstones.forEach(item => dirtyAccounts.add(item.accountId));
    if (!dirtyAccounts.size) return undefined;
    clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      dirtyAccounts.forEach(accountId => syncAccount(accountId));
    }, PUSH_DEBOUNCE);
    return () => clearTimeout(pushTimerRef.current);
  }, [events, isLoaded, stateLoaded, stateRef, syncAccount]);

  /** Call when the user deletes events: remote copies are deleted on the next push. */
  const recordDeletions = useCallback((deletedEvents = []) => {
    const tombstones = deletedEvents.map(tombstoneFor).filter(Boolean);
    if (!tombstones.length) return;
    updateState(state => ({ tombstones: [...state.tombstones.filter(item => !tombstones.some(t => t.href === item.href)), ...tombstones] }));
  }, [updateState]);

  /** Forget everything about an account (on removal). */
  const forgetAccount = useCallback((accountId) => {
    updateState(state => ({ tombstones: state.tombstones.filter(item => item.accountId !== accountId) }));
  }, [updateState]);

  return { syncAccount, syncDue, recordDeletions, forgetAccount };
}
