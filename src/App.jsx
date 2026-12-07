import React, { Suspense, lazy, useCallback, useState, useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { CalendarArrowDown, HardDrive, X } from 'lucide-react';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { type } from '@tauri-apps/plugin-os';
import { relaunch } from '@tauri-apps/plugin-process';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import CalendarView from "./components/CalendarView";
import Titlebar from "./components/Titlebar";
import ContextMenu from "./components/ContextMenu";
import NotificationToast from "./components/NotificationToast";
import CommandPalette from "./components/CommandPalette";
import AppSidebar from "./components/shell/AppSidebar";
import TodayView from "./components/views/TodayView";
import "./App.css";
import { consumeRecoveredFiles, loadEvents, saveEventsLatest, loadSettings, saveSettings } from "./services/fileManager";
import { ExtensionManager, ExtensionStore } from "./extensions";
import { clearDiscordPresence, updateDiscordPresence } from "./services/discordRpc";
import { consumeRuntimeSession, saveRuntimeSession } from "./services/runtimeSession";

import { playRingtone, playNotificationSound, configureSounds, resumeAudioContext } from "./utils/sound";
import { detachOccurrence, excludeOccurrence, formatEventDate, normalizeEvent, normalizeEvents, normalizeSettings } from "./domain/events";
import { recordAiUsage } from "./domain/aiUsage";
import { applyIcsImportOptions, normalizeWebcalUrl } from "./domain/icsImport";
import { mergeImportedEvents } from "./domain/calendarImport";
import { addDismissedIcsKey, findIcsSourceByUrl, mergeIcsSyncState, normalizeIcsSources, removeIcsSource } from "./domain/icsSources";
import { ICS_SYNC_CONCURRENCY, computeNextIcsSyncDelay, isIcsSourceDue, mapWithConcurrency } from "./domain/icsScheduler";
import { applyNotificationMarks, buildReminderNotifications, snoozeEventOccurrence } from "./domain/reminders";
import { computeReminderCheckDelay } from "./domain/reminderScheduler";
import { getCachedLocalAiStatus, isModelReady, refreshLocalAiStatus, subscribeLocalAiStatus } from "./services/localAi";
import { setActiveAiSettings } from "./services/activeAiSettings";
import { FastAverageColor } from "fast-average-color";
import { resolveBackgroundImageUrl } from "./utils/background";
import { getCompatibleWindowEffect } from "./utils/windowEffects";
import { toDayKey } from "./domain/events";
import { naturalInputToEvent, parseNaturalInput } from "./domain/naturalLanguage";
import { canRedo, canUndo, createHistory, deserializeHistory, HISTORY_FILE, recordHistory, redo as redoHistory, revertEntry, serializeHistory, undo as undoHistory } from "./domain/history";
import { buildTaskBlockEvent, normalizeTask, normalizeTasks, planTaskBlocks, reconcileTaskBlocks, TASKS_FILE } from "./domain/tasks";
import { createFocusSession, FOCUS_FILE, finishFocusSession, focusStateAt, normalizeFocusLog, pauseFocusSession, resumeFocusSession, skipFocusPhase } from "./domain/focus";
import { filterByProfile } from "./domain/profiles";
import { conflictKeySet, detectConflicts } from "./domain/availability";
import { buildTravelNotifications } from "./domain/travel";
import { normalizeCaldavAccount, normalizeCaldavAccounts } from "./domain/caldavAccounts";
import { caldavSecretKey, deleteSecret, setSecret } from "./services/secrets";
import { usePersistentJson } from "./hooks/usePersistentJson";
import { useAppearance } from "./hooks/useAppearance";
import { useNow } from "./hooks/useNow";
import { useCaldavSync } from "./hooks/useCaldavSync";
import { withViewTransition } from "./lib/motion";

// Heavy, on-demand surfaces are split out of the startup bundle: they are only
// downloaded and parsed the first time the user opens them.
const SettingsModal = lazy(() => import("./components/SettingsModal"));
const Dexter = lazy(() => import("./components/Dexter"));
const ExtensionGalleryModal = lazy(() => import("./components/ExtensionGalleryModal"));
const CalendarImportWizard = lazy(() => import("./components/CalendarImportWizard"));
const EventModal = lazy(() => import("./components/EventModal"));
const RemindersModal = lazy(() => import("./components/RemindersModal"));
const TasksView = lazy(() => import("./components/views/TasksView"));
const InsightsView = lazy(() => import("./components/views/InsightsView"));
const FocusMode = lazy(() => import("./components/FocusMode"));
const HistoryPanel = lazy(() => import("./components/HistoryPanel"));

const SECTIONS = ['today', 'calendar', 'tasks', 'insights', 'dexter'];
const NOTES_FILE = 'notes.json';
const isTextField = (element) => Boolean(element?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]'));
const readSidebarCollapsed = () => {
  try { return localStorage.getItem('caltemp-sidebar-collapsed') === '1'; } catch { return false; }
};
const loadExportView = () => import("./utils/exportView");
// ICS parsing (ical.js) is only needed once a subscription syncs or a subscribed event is edited.
const loadIcsSync = () => import("./services/icsSync");

function getIcsFetcher() {
  const fetcher = window.__TAURI_INTERNALS__ ? tauriFetch : globalThis.fetch;
  return typeof fetcher === 'function' ? fetcher : null;
}

const isSeriesEvent = (event) => Boolean(event?.recurrence && event.recurrence !== 'none');
const occurrenceLabel = (date) => new Date(date).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

function App() {
  const [events, setEvents] = useState([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // Settings is lazy-loaded on first open, then kept mounted so in-flight work
  // (update download, ICS import) survives closing the panel.
  const [hasOpenedSettings, setHasOpenedSettings] = useState(false);
  if (isSettingsOpen && !hasOpenedSettings) setHasOpenedSettings(true);
  const [settingsInitialTab, setSettingsInitialTab] = useState('general');
  const [isImportWizardOpen, setIsImportWizardOpen] = useState(false);
  const [section, setSection] = useState('today');
  const previousSectionRef = useRef('today');
  const isDexterOpen = section === 'dexter';
  const navigate = useCallback((next) => {
    if (!SECTIONS.includes(next)) return;
    setSection(current => {
      if (current === next) return current;
      if (current !== 'dexter') previousSectionRef.current = current;
      return next;
    });
  }, []);
  const setIsDexterOpen = useCallback((open) => {
    if (open) navigate('dexter');
    else setSection(current => (current === 'dexter' ? previousSectionRef.current || 'calendar' : current));
  }, [navigate]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [paletteMode, setPaletteMode] = useState('search');
  const [isFocusOpen, setIsFocusOpen] = useState(false);
  const [focusTaskId, setFocusTaskId] = useState(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [editorDuration, setEditorDuration] = useState(null);
  const [flash, setFlash] = useState(null);
  const flashTimerRef = useRef(null);
  const now = useNow();
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);
  // Modals are fetched on first use, then kept mounted for their close animations.
  const [hasOpenedEventModal, setHasOpenedEventModal] = useState(false);
  if (isEventModalOpen && !hasOpenedEventModal) setHasOpenedEventModal(true);
  const [hasOpenedReminders, setHasOpenedReminders] = useState(false);
  if (isRemindersOpen && !hasOpenedReminders) setHasOpenedReminders(true);
  const [calendarNavigation, setCalendarNavigation] = useState(null);
  const [localAiStatus, setLocalAiStatus] = useState(getCachedLocalAiStatus);
  const [selectedDate, setSelectedDate] = useState(null);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [osType, setOsType] = useState('');
  const [contextMenu, setContextMenu] = useState({ visible: false, x: 0, y: 0 });
  const [isLoaded, setIsLoaded] = useState(false);
  const [toastNotification, setToastNotification] = useState(null);
  const [silentBadgeCount, setSilentBadgeCount] = useState(0);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [extensionActions, setExtensionActions] = useState([]);
  const [extensionGallery, setExtensionGallery] = useState(null);
  const [installedExtensions, setInstalledExtensions] = useState([]);
  const [extensionErrors, setExtensionErrors] = useState([]);
  const [calendarView, setCalendarView] = useState('month');
  const [startedAt] = useState(() => Date.now());
  const calendarExportRef = useRef(null);
  const eventsRef = useRef([]);
  const settingsRef = useRef({});
  const extensionManagerRef = useRef(null);
  const icsQueueRef = useRef(Promise.resolve());
  const notifyRef = useRef(null);

  const [settings, setSettings] = useState({
    theme: 'dark',
    notifications: true,
    aiEnabled: true,
    discordRpcEnabled: false
  });
  const [previewSettings, setPreviewSettings] = useState(null);
  const currentSettings = previewSettings || settings;
  useAppearance({ themeMode: currentSettings.themeMode, reduceMotion: currentSettings.reduceMotion });

  // Local documents beside events/settings (atomic writes, coalesced).
  const [tasks, updateTasks, { ref: tasksRef }] = usePersistentJson(TASKS_FILE, {
    initial: [],
    deserialize: (raw) => normalizeTasks(Array.isArray(raw) ? raw : raw?.tasks),
    serialize: (value) => ({ version: 1, tasks: value }),
  });
  const [focusData, updateFocusData, { ref: focusRef }] = usePersistentJson(FOCUS_FILE, {
    initial: { active: null, log: [] },
    deserialize: (raw) => ({ active: raw?.active || null, log: normalizeFocusLog(raw?.log) }),
  });
  const [history, updateHistory, { ref: historyRef }] = usePersistentJson(HISTORY_FILE, {
    initial: createHistory(),
    deserialize: deserializeHistory,
    serialize: serializeHistory,
  });
  const [notes, updateNotes] = usePersistentJson(NOTES_FILE, {
    initial: { daily: {} },
    deserialize: (raw) => ({ daily: raw && typeof raw.daily === 'object' ? raw.daily : {} }),
  });

  const showFlash = useCallback((text, action = null) => {
    clearTimeout(flashTimerRef.current);
    setFlash({ id: Date.now(), text, action });
    flashTimerRef.current = setTimeout(() => setFlash(null), action ? 6000 : 3200);
  }, []);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  useEffect(() => {
    settingsRef.current = settings;
    setActiveAiSettings(settings);
  }, [settings]);

  // Leaving the ACP provider (or turning Dexter off) frees the agent at once.
  const acpActive = settings.aiEnabled !== false && settings.aiProvider?.kind === 'acp';
  const wasAcpActiveRef = useRef(false);
  useEffect(() => {
    if (acpActive) {
      wasAcpActiveRef.current = true;
      return;
    }
    if (!wasAcpActiveRef.current) return;
    wasAcpActiveRef.current = false;
    import("./services/acpAgent").then(({ stopAcpAgent }) => stopAcpAgent()).catch(() => {});
  }, [acpActive]);

  // Every event mutation goes through here: the ref is updated synchronously so
  // concurrent async flows (ICS sync, reminders, extensions) always read the
  // latest list, and disk writes are coalesced.
  const commitEvents = useCallback((nextEvents) => {
    eventsRef.current = nextEvents;
    setEvents(nextEvents);
    return saveEventsLatest(nextEvents);
  }, []);

  const persistSettings = useCallback(async (nextSettings) => {
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    if (window.__TAURI_INTERNALS__) {
      await saveSettings(nextSettings);
    }
  }, []);

  const patchSettings = useCallback((patch) => persistSettings(normalizeSettings({
    ...settingsRef.current,
    ...patch,
  })).catch(error => console.error('Failed to save settings:', error)), [persistSettings]);

  useEffect(() => {
    const handleAiUsage = async (event) => {
      const current = settingsRef.current || {};
      const next = normalizeSettings({
        ...current,
        aiUsageStats: recordAiUsage(current.aiUsageStats, event.detail),
      });
      settingsRef.current = next;
      setSettings(next);
      if (!window.__TAURI_INTERNALS__) return;
      try {
        await saveSettings(next);
      } catch (error) {
        console.error('Failed to save AI usage stats:', error);
      }
    };

    window.addEventListener('caltemp:ai-usage', handleAiUsage);
    return () => window.removeEventListener('caltemp:ai-usage', handleAiUsage);
  }, []);

  // Load Data
  useEffect(() => {
    async function initData() {
      try {
        const isTauriRuntime = Boolean(window.__TAURI_INTERNALS__);
        const os = isTauriRuntime ? await type() : '';
        setOsType(os);

        const [loadedEvents, loadedSettings] = isTauriRuntime
          ? await Promise.all([
              loadEvents(),
              loadSettings()
            ])
          : [[], {}];

        // Determine defaults based on OS
        let defaultSettings = normalizeSettings({
          theme: 'dark',
          notifications: true,
          aiEnabled: true,
          discordRpcEnabled: false,
          fontSize: 16
        });

        if (os === 'macos') {
          defaultSettings.titlebarStyle = 'macos';
          defaultSettings.windowEffect = 'none';
        } else if (os === 'windows') {
          defaultSettings.titlebarStyle = 'windows';
          defaultSettings.windowEffect = 'mica';
        } else if (os === 'linux') {
          defaultSettings.titlebarStyle = 'windows';
          defaultSettings.windowEffect = 'none';
        }

        // Merge: loadedSettings overrides defaults
        // If loadedSettings is empty (first run), defaults will be used.
        // If loadedSettings has some keys, they override defaults.
        // We merge defaults first, then loadedSettings.
        const finalSettings = normalizeSettings({
          ...defaultSettings,
          ...loadedSettings,
          windowEffect: getCompatibleWindowEffect(loadedSettings?.windowEffect || defaultSettings.windowEffect, os),
        });
        const runtimeSession = isTauriRuntime ? await consumeRuntimeSession() : null;

        // Configure sounds
        configureSounds(finalSettings.soundConfig || {});

        const initialEvents = normalizeEvents(loadedEvents || [], finalSettings);
        eventsRef.current = initialEvents;
        setEvents(initialEvents);
        setSettings(finalSettings);
        if (runtimeSession?.calendarView) {
          setCalendarView(runtimeSession.calendarView);
        }
        if (runtimeSession?.selectedDate) {
          setSelectedDate(new Date(runtimeSession.selectedDate));
        }
        if (runtimeSession?.settingsTab) {
          setSettingsInitialTab(runtimeSession.settingsTab);
          setIsSettingsOpen(true);
        }
        setIsLoaded(true);

        const recovered = consumeRecoveredFiles();
        if (recovered.length) {
          setToastNotification({
            id: `recovered-${Date.now()}`,
            title: 'Données restaurées',
            body: `${recovered.join(', ')} était endommagé : la dernière sauvegarde a été rechargée.`,
            type: 'info',
          });
        }

        // Apply window effect on startup
        if (finalSettings.windowEffect) {
          invoke('set_window_effect', { effect: getCompatibleWindowEffect(finalSettings.windowEffect, os) });
        }

        // Attempt to resume audio context on first user interaction
        const resumeAudio = () => {
          resumeAudioContext();
          window.removeEventListener('click', resumeAudio);
          window.removeEventListener('keydown', resumeAudio);
        };
        window.addEventListener('click', resumeAudio);
        window.addEventListener('keydown', resumeAudio);

        // Request notification permission
        let permissionGranted = await isPermissionGranted();
        if (!permissionGranted) {
          const permission = await requestPermission();
          permissionGranted = permission === 'granted';
        }
      } catch (error) {
        console.error("Init error:", error);
      }
    }
    initData();
  }, []);

  // Apply font size to root for rem scaling
  useEffect(() => {
    // Default to 16px if undefined
    const size = currentSettings.fontSize || 16;
    document.documentElement.style.fontSize = `${size}px`;
  }, [currentSettings.fontSize]);

  useEffect(() => {
    if (!currentSettings.appBackground || currentSettings.autoAccentFromBackground === false) return;
    const fac = new FastAverageColor();
    fac.getColorAsync(resolveBackgroundImageUrl(currentSettings.appBackground), { crossOrigin: 'anonymous' })
      .then(color => {
        document.documentElement.style.setProperty('--caltemp-accent', color.hex);
      })
      .catch(() => {
        document.documentElement.style.setProperty('--caltemp-accent', '#3b82f6');
    });
    return () => fac.destroy();
  }, [currentSettings.appBackground, currentSettings.autoAccentFromBackground]);

  // Helper for notifications
  const notify = React.useCallback(async (title, body, type = 'info', meta = {}) => {
    if (!settings.notifications) return;

    const focusSession = focusRef.current?.active;
    const focusSilenced = type === 'reminder'
      && focusSession
      && settingsRef.current.focus?.silenceNotifications !== false
      && focusStateAt(focusSession, new Date()).phase === 'work'
      && !meta.reminderItems?.some(item => item.phase === 'leave');
    if ((settings.notificationMode === 'silent' || focusSilenced) && type === 'reminder') {
      setSilentBadgeCount(count => count + (meta.count || 1));
      return;
    }

    if (type === 'reminder') {
      await playRingtone();
    } else {
      await playNotificationSound();
    }

    // Always show internal toast
    setToastNotification({ id: Date.now().toString(), title, body, type, ...meta });

    try {
        sendNotification({ title, body });
    } catch (e) {
        console.error("Failed to send native notification:", e);
    }

    // Handle background / minimized state
    if (!document.hasFocus()) {
       try {
          const appWindow = getCurrentWindow();
          await appWindow.unminimize();
          await appWindow.setFocus();
       } catch (e) {
          console.error("Failed to focus window:", e);
          // Fallback to system notification if focus fails 
          // (user asked not to use PowerShell, but if we can't focus, we might miss it completely. 
          // However, user was emphatic about 'le logiciel'. Let's trust the sound + unminimize focus)
       }
    }
  }, [settings.notifications, settings.notificationMode, focusRef]);

  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  const getFetcher = useCallback(() => getIcsFetcher(), []);
  const { syncAccount: syncCaldavAccountById, recordDeletions, forgetAccount: forgetCaldavAccount } = useCaldavSync({
    isLoaded,
    events,
    eventsRef,
    settingsRef,
    commitEvents,
    persistSettings,
    notify,
    getFetcher,
  });

  /**
   * User-initiated event changes: recorded in the undo history, and deleted
   * CalDAV events are queued for remote deletion. Background work (syncs,
   * reminder marks) keeps using `commitEvents` directly.
   */
  const commitUserEvents = useCallback((nextEvents, { label, source = 'user' } = {}) => {
    const previous = eventsRef.current;
    updateHistory(current => recordHistory(current, { label, previous, next: nextEvents, source }));
    const nextIds = new Set(nextEvents.map(event => event.id));
    recordDeletions(previous.filter(event => !nextIds.has(event.id)));
    return commitEvents(nextEvents);
  }, [commitEvents, recordDeletions, updateHistory]);

  const applyHistoryStep = useCallback((step, verb) => {
    if (!step) return;
    const previous = eventsRef.current;
    updateHistory(step.history);
    const nextIds = new Set(step.events.map(event => event.id));
    recordDeletions(previous.filter(event => !nextIds.has(event.id)));
    commitEvents(step.events).catch(error => console.error('Failed to save events:', error));
    showFlash(`${verb} : ${step.entry.label}`);
  }, [commitEvents, recordDeletions, showFlash, updateHistory]);

  const handleUndo = useCallback(() => applyHistoryStep(undoHistory(historyRef.current, eventsRef.current), 'Annulé'), [applyHistoryStep, historyRef]);
  const handleRedo = useCallback(() => applyHistoryStep(redoHistory(historyRef.current, eventsRef.current), 'Rétabli'), [applyHistoryStep, historyRef]);
  const handleRevertEntry = useCallback((entry) => {
    const next = revertEntry(historyRef.current, eventsRef.current, entry.id);
    if (!next) return;
    commitUserEvents(next, { label: `Restauration : ${entry.label}` });
    showFlash(`Restauré : ${entry.label}`);
  }, [commitUserEvents, historyRef, showFlash]);

  // A deleted task block unschedules its task.
  useEffect(() => {
    const { tasks: reconciled, changed } = reconcileTaskBlocks(tasksRef.current, events);
    if (changed) updateTasks(reconciled);
  }, [events, tasksRef, updateTasks]);

  const refreshExtensions = useCallback(async () => {
    const store = new ExtensionStore();
    await Promise.resolve();
    setExtensionActions([]);
    setExtensionGallery(null);
    const manager = new ExtensionManager({
      store,
      host: {
        getEvents: () => eventsRef.current,
        getSettings: () => settingsRef.current,
        createEvent: async (event) => {
          const eventToSave = normalizeEvent({
            id: event.id || Date.now().toString(),
            date: event.date || new Date().toISOString(),
            title: event.title || 'Sans titre',
            ...event,
          }, settingsRef.current);
          const updatedEvents = [...eventsRef.current, eventToSave];
          await commitEvents(updatedEvents);
          manager.emit('calendar:event-created', { event: eventToSave });
          return eventToSave;
        },
        updateEvent: async (event) => {
          const eventToSave = normalizeEvent(event, settingsRef.current);
          const updatedEvents = eventsRef.current.map((item) =>
            item.id === eventToSave.id ? eventToSave : item
          );
          await commitEvents(updatedEvents);
          manager.emit('calendar:event-updated', { event: eventToSave });
          return eventToSave;
        },
        deleteEvent: async (eventId) => {
          const updatedEvents = eventsRef.current.filter((item) => item.id !== eventId);
          await commitEvents(updatedEvents);
          manager.emit('calendar:event-deleted', { eventId });
        },
        notify,
        registerAction: (action) => {
          if (!action || typeof action.id !== 'string' || typeof action.label !== 'string' || typeof action.run !== 'function') {
            return () => {};
          }

          const extensionAction = {
            id: `extension-${action.id}`,
            label: action.label,
            run: action.run,
          };

          setExtensionActions((current) => [
            ...current.filter((item) => item.id !== extensionAction.id),
            extensionAction,
          ]);

          return () => {
            setExtensionActions((current) => current.filter((item) => item.id !== extensionAction.id));
          };
        },
        openGallery: (gallery) => setExtensionGallery(gallery),
      },
    });

    extensionManagerRef.current = manager;
    await manager.initialize();
    setInstalledExtensions(manager.getInstalled());
    setExtensionErrors(manager.getErrors());
    manager.emit('app:ready', { version: settingsRef.current?.version });
  }, [commitEvents, notify]);

  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;

    queueMicrotask(() => {
      if (cancelled) return;
      refreshExtensions().catch((error) => {
        if (cancelled) return;
        console.error('Failed to initialize extensions:', error);
        setExtensionErrors([{ extensionId: 'runtime', message: error.message }]);
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isLoaded, refreshExtensions]);

  useEffect(() => {
    if (!isLoaded) return;

    if (!currentSettings.discordRpcEnabled) {
      clearDiscordPresence();
      return;
    }

    const presenceSection = isSettingsOpen ? 'settings' : focusData.active ? 'focus' : section;
    updateDiscordPresence({ section: presenceSection, view: calendarView, startedAt });
  }, [
    calendarView,
    currentSettings.discordRpcEnabled,
    focusData.active,
    isLoaded,
    isSettingsOpen,
    section,
    startedAt,
  ]);

  // Check for reminders dynamically to save battery when in background
  useEffect(() => {
    let timeoutId;
    let cancelled = false;

    const checkReminders = () => {
      if (cancelled) return;
      const now = new Date();
      const currentEvents = eventsRef.current;
      const notifications = [
        ...buildReminderNotifications(currentEvents, now),
        ...buildTravelNotifications(currentEvents, now, settingsRef.current.travel),
      ];

      for (const notification of notifications) {
        notifyRef.current?.(notification.title, notification.body, notification.type, {
          reminderItems: notification.items,
          count: notification.items?.length || 1,
        });
      }

      const marked = applyNotificationMarks(currentEvents, notifications);
      if (isLoaded && marked.changed) {
        commitEvents(marked.events).catch(error => console.error('Failed to save reminder marks:', error));
      }

      const delay = computeReminderCheckDelay({
        events: marked.events,
        now,
        hidden: document.hidden,
        travel: settingsRef.current.travel,
      });
      timeoutId = setTimeout(checkReminders, delay);
    };

    const scheduleSoon = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(checkReminders, document.hidden ? 30000 : 5000);
    };

    scheduleSoon();
    document.addEventListener('visibilitychange', scheduleSoon);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', scheduleSoon);
    };
  }, [commitEvents, isLoaded]);

  const handleAddEvent = useCallback((date, durationMinutes = null) => {
    setSelectedDate(date instanceof Date ? date : new Date(date || Date.now()));
    setEditorDuration(durationMinutes);
    setSelectedEvent(null);
    setIsEventModalOpen(true);
  }, []);

  const saveEventInternal = useCallback(async (newEvent, { label, source = 'user', silent = false } = {}) => {
    const currentEvents = eventsRef.current;
    const existingEvent = currentEvents.find(event => event.id === newEvent.id);
    // New events go to the default CalDAV calendar when one is set.
    let draft = existingEvent ? { ...existingEvent, ...newEvent } : { ...newEvent };
    if (!existingEvent && draft.caldav === undefined && !draft.source) {
      const target = normalizeCaldavAccounts(settingsRef.current.caldavAccounts)
        .find(account => account.enabled && account.defaultTarget && !account.readOnly && account.calendarUrl
          && (!account.profile || !draft.profile || account.profile === draft.profile));
      if (target) draft = { ...draft, caldav: { accountId: target.id, href: null } };
    }
    // Editors only send the fields they show: keep everything else (source,
    // import keys, location, geo...) so subscribed events stay linked to their feed.
    if (draft.caldav === null) delete draft.caldav;
    // Moving a series start moves its excluded occurrences with it.
    if (existingEvent?.exdates?.length && newEvent.date && isSeriesEvent(draft) && !newEvent.exdates) {
      const delta = new Date(newEvent.date).getTime() - new Date(existingEvent.originalDate || existingEvent.date).getTime();
      if (delta) draft.exdates = existingEvent.exdates.map(time => time + delta);
    }
    let normalizedEvent = normalizeEvent(draft, settingsRef.current);
    if (existingEvent?.source === 'ics-url') {
      const { diffEventFields } = await loadIcsSync();
      const edited = diffEventFields(existingEvent, normalizedEvent);
      if (edited.length) {
        normalizedEvent = {
          ...normalizedEvent,
          localOverrides: Array.from(new Set([...(existingEvent.localOverrides || []), ...edited])),
        };
      }
    }
    const isUpdate = Boolean(existingEvent);
    const updatedEvents = existingEvent
      ? currentEvents.map(e => e.id === normalizedEvent.id ? normalizedEvent : e)
      : [...currentEvents, normalizedEvent];

    await commitUserEvents(updatedEvents, {
      label: label || `${isUpdate ? 'Modification' : 'Création'} de « ${normalizedEvent.title} »`,
      source,
    });
    extensionManagerRef.current?.emit(
      isUpdate ? 'calendar:event-updated' : 'calendar:event-created',
      { event: normalizedEvent }
    );

    if (!silent) {
      showFlash(`${isUpdate ? 'Modifié' : 'Créé'} : ${normalizedEvent.title} · ${formatEventDate(normalizedEvent.date, settingsRef.current)}`);
    }
    return updatedEvents;
  }, [commitUserEvents, showFlash]);

  const handleSaveEvent = useCallback((newEvent, { scope = 'series', occurrenceDate = null } = {}) => {
    if (scope === 'occurrence' && occurrenceDate) {
      const patch = { ...newEvent };
      delete patch.id;
      delete patch.recurrence;
      return saveOccurrenceRef.current?.(newEvent.id, occurrenceDate, patch);
    }
    return saveEventInternal(newEvent);
  }, [saveEventInternal]);
  // saveOccurrence is declared further down (it needs the undo handlers).
  const saveOccurrenceRef = useRef(null);

  const handleImportEvents = async (importedEvents, importOptions = {}) => {
    const sourceId = importOptions.sourceId || '';
    const preparedEvents = applyIcsImportOptions(importedEvents, {
      ...importOptions,
      preferInferredCategory: Boolean(sourceId),
    });
    const normalizedImports = normalizeEvents(preparedEvents, settings);
    const currentEvents = eventsRef.current;
    if (sourceId) {
      const { upsertIcsSourceEvents } = await loadIcsSync();
      const newEvents = upsertIcsSourceEvents({
        existingEvents: currentEvents,
        importedEvents: normalizedImports,
        sourceId,
        settings,
      }).events;
      await commitUserEvents(newEvents, { label: 'Importation d’un agenda', source: 'import' });
      notify('Importation', `${normalizedImports.length} événements importés ou actualisés`, 'success');
      return { added: normalizedImports.length, updated: 0, skipped: 0 };
    }

    const { events: newEvents, stats } = mergeImportedEvents(currentEvents, normalizedImports, {
      allowDuplicates: Boolean(importOptions.allowDuplicates),
    });
    await commitUserEvents(newEvents, { label: `Importation : ${stats.added} ajouté(s), ${stats.updated} mis à jour`, source: 'import' });
    notify('Importation', `${stats.added} ajoutés, ${stats.updated} mis à jour`, 'success');
    return stats;
  };

  const openImportWizard = useCallback(() => {
    setIsSettingsOpen(false);
    setIsImportWizardOpen(true);
  }, []);

  const openIcsSubscriptions = useCallback(() => {
    setIsImportWizardOpen(false);
    setSettingsInitialTab('productivity');
    setIsSettingsOpen(true);
  }, []);

  /**
   * Single entry point for every subscription refresh (startup, timer, focus,
   * network back online, manual button, toggle, new source).
   *
   * - Runs are serialised, so two syncs never interleave.
   * - Feeds are downloaded in parallel, outside of any state snapshot.
   * - Results are merged into the *current* events and settings once the
   *   downloads are done, so edits made meanwhile are never rolled back.
   * - Unchanged feeds (HTTP 304 or same content) cost no re-render and no write.
   */
  const runIcsSync = useCallback((pickSources, { force = false, now, extraSource = null } = {}) => {
    const task = icsQueueRef.current.then(async () => {
      const fetcher = getIcsFetcher();
      const at = now || new Date();
      const known = normalizeIcsSources(settingsRef.current.icsSources || []);
      const targets = pickSources(extraSource ? [...known, extraSource] : known, at);
      if (!targets.length) return [];
      if (!fetcher) {
        return targets.map(source => ({
          source,
          status: 'error',
          stats: { added: 0, updated: 0, removed: 0 },
          error: new Error('Le moteur réseau ICS est indisponible.'),
        }));
      }

      const { applyIcsFetchResult, fetchIcsSource } = await loadIcsSync();
      const fetched = await mapWithConcurrency(targets, ICS_SYNC_CONCURRENCY, source => fetchIcsSource({
        source,
        events: eventsRef.current,
        settings: settingsRef.current,
        fetcher,
        now: at,
        force,
      }));

      // Merge phase: synchronous, on the latest state.
      const liveSources = normalizeIcsSources(settingsRef.current.icsSources || []);
      const liveIds = new Set(liveSources.map(source => source.id));
      let nextEvents = eventsRef.current;
      const outcomes = fetched.map((result) => {
        const stillSubscribed = liveIds.has(result.source.id) || result.source.id === extraSource?.id;
        // A source removed or disabled while it was downloading must not bring its events back.
        const liveSource = liveSources.find(source => source.id === result.source.id);
        if (!stillSubscribed || (liveSource && !liveSource.enabled && result.status === 'changed')) {
          return { ...result, skipped: true, stats: { added: 0, updated: 0, removed: 0 } };
        }
        if (result.status === 'skipped') return { ...result, skipped: true, stats: { added: 0, updated: 0, removed: 0 } };
        const applied = applyIcsFetchResult({ events: nextEvents, result, settings: settingsRef.current });
        nextEvents = applied.events;
        return { ...result, source: applied.source, stats: applied.stats, changed: applied.changed };
      });

      if (nextEvents !== eventsRef.current) await commitEvents(nextEvents);

      const synced = outcomes.filter(outcome => !outcome.skipped).map(outcome => outcome.source);
      if (synced.length) {
        const current = normalizeIcsSources(settingsRef.current.icsSources || []);
        // A new source is kept only once its first download worked.
        const newSources = outcomes
          .filter(outcome => outcome.source.id === extraSource?.id && outcome.status !== 'error' && !outcome.skipped)
          .map(outcome => outcome.source)
          .filter(source => !current.some(item => item.id === source.id));
        const nextSettings = normalizeSettings({
          ...settingsRef.current,
          icsSources: mergeIcsSyncState([...current, ...newSources], synced),
        });
        await persistSettings(nextSettings);
      }
      return outcomes;
    });
    // Keep the queue alive whatever happens to this run.
    icsQueueRef.current = task.catch((error) => console.error('ICS sync failed:', error));
    return task;
  }, [commitEvents, persistSettings]);

  const syncIcsSourceById = useCallback(async (sourceId, options = {}) => {
    const [outcome] = await runIcsSync(
      sources => {
        const source = sources.find(item => item.id === sourceId);
        if (!source) return [];
        if (!options.source) return [source];
        // The caller's copy may carry unsaved edits; its sync status may be stale.
        return [mergeIcsSyncState([{ ...source, ...options.source }], [source]).find(item => item.id === sourceId)];
      },
      { force: options.force !== false, now: options.now },
    );
    return outcome || null;
  }, [runIcsSync]);

  const addAndSyncIcsSource = useCallback(async (source) => {
    const sources = normalizeIcsSources(settingsRef.current.icsSources || []);
    const duplicate = findIcsSourceByUrl(sources, source.url || '');
    if (duplicate) {
      return {
        duplicate: true,
        source: duplicate,
        stats: { added: 0, updated: 0, removed: 0 },
      };
    }

    const candidate = {
      ...source,
      url: normalizeWebcalUrl(source.url),
      id: source.id || `custom-${Date.now()}`,
      type: 'url',
      enabled: true,
    };
    const sourceToSync = normalizeIcsSources([candidate]).find(item => item.id === candidate.id);

    const [outcome] = await runIcsSync(
      () => [sourceToSync],
      // A source whose first download fails is not saved: the user fixes the URL first.
      { force: true, extraSource: sourceToSync },
    );
    return outcome || { source: sourceToSync, stats: { added: 0, updated: 0, removed: 0 }, skipped: true };
  }, [runIcsSync]);

  const toggleIcsSource = useCallback(async (sourceId, enabled) => {
    const sources = normalizeIcsSources(settingsRef.current.icsSources || []);
    const source = sources.find(item => item.id === sourceId);
    if (!source) return null;
    const nextSource = { ...source, enabled: Boolean(enabled) };
    const nextSettings = normalizeSettings({
      ...settingsRef.current,
      icsSources: sources.map(item => item.id === sourceId ? nextSource : item),
    });
    await persistSettings(nextSettings);
    if (nextSource.enabled && nextSource.url) {
      return syncIcsSourceById(sourceId, { force: true, source: nextSource });
    }
    return { source: nextSource, stats: { added: 0, updated: 0, removed: 0 }, skipped: true };
  }, [persistSettings, syncIcsSourceById]);

  const removeIcsSourceById = useCallback(async (sourceId, { preserveEvents = false } = {}) => {
    const sources = normalizeIcsSources(settingsRef.current.icsSources || []);
    const source = sources.find(item => item.id === sourceId);
    if (!source) return { removedEvents: 0, preservedEvents: 0 };

    let removedEvents = 0;
    let preservedEvents = 0;
    const nextEvents = eventsRef.current.reduce((acc, event) => {
      if (event.source === 'ics-url' && event.importSourceId === sourceId) {
        if (!preserveEvents) {
          removedEvents += 1;
          return acc;
        }
        preservedEvents += 1;
        acc.push(normalizeEvent({
          ...event,
          source: 'local',
          importSourceId: null,
          importSourceLabel: '',
          importKey: '',
        }, settingsRef.current));
        return acc;
      }
      acc.push(event);
      return acc;
    }, []);

    await commitEvents(nextEvents);

    const nextSettings = normalizeSettings({
      ...settingsRef.current,
      icsSources: removeIcsSource(sources, sourceId),
    });
    await persistSettings(nextSettings);
    notify(
      'Source ICS',
      preserveEvents
        ? `${preservedEvents} événement(s) conservé(s) en local`
        : `${removedEvents} événement(s) supprimé(s)`,
      'success',
    );
    return { source, removedEvents, preservedEvents };
  }, [commitEvents, persistSettings, notify]);

  // Background refresh: each source follows its own interval, failing sources
  // back off (1, 2, 4... minutes up to their interval), and a refresh is pulled
  // forward when the window regains focus or the network comes back.
  const syncDueIcsSources = useCallback(({ force = false } = {}) => runIcsSync(
    (sources, now) => sources.filter(source => source.enabled && source.type === 'url' && source.url
      && (force || isIcsSourceDue(source, now))),
    { force: false },
  ), [runIcsSync]);

  useEffect(() => {
    if (!isLoaded) return undefined;
    let timeoutId;
    let disposed = false;

    const schedule = () => {
      clearTimeout(timeoutId);
      if (disposed) return;
      const sources = normalizeIcsSources(settingsRef.current.icsSources || []);
      const delay = computeNextIcsSyncDelay(sources, new Date(), { hidden: document.hidden });
      timeoutId = setTimeout(tick, delay);
    };
    const tick = () => {
      if (disposed) return;
      syncDueIcsSources().finally(schedule);
    };
    const pullForward = () => {
      if (document.hidden || !navigator.onLine) return;
      clearTimeout(timeoutId);
      syncDueIcsSources().finally(schedule);
    };

    // Startup: refresh everything once, conditionally (cheap when nothing changed).
    syncDueIcsSources({ force: true }).finally(schedule);
    document.addEventListener('visibilitychange', pullForward);
    window.addEventListener('focus', pullForward);
    window.addEventListener('online', pullForward);
    return () => {
      disposed = true;
      clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', pullForward);
      window.removeEventListener('focus', pullForward);
      window.removeEventListener('online', pullForward);
    };
  }, [isLoaded, syncDueIcsSources]);

  // --- Recurring series: one occurrence at a time ---------------------------
  /** Detaches one occurrence of a series with `patch` applied (EXDATE + standalone event). */
  const saveOccurrence = useCallback(async (seriesId, occurrenceDate, patch, { label, source = 'user', silent = false } = {}) => {
    const base = eventsRef.current.find(event => event.id === seriesId);
    if (!base || !isSeriesEvent(base)) return null;
    if (base.caldav?.readOnly) {
      showFlash('Cet événement provient d’un agenda en lecture seule.');
      return null;
    }
    const { series, exception } = detachOccurrence(base, occurrenceDate, patch);
    if (base.source === 'ics-url') {
      series.localOverrides = Array.from(new Set([...(base.localOverrides || []), 'exdates']));
    }
    const normalizedSeries = normalizeEvent(series, settingsRef.current);
    const normalizedException = normalizeEvent(exception, settingsRef.current);
    const next = [...eventsRef.current.map(event => (event.id === base.id ? normalizedSeries : event)), normalizedException];
    await commitUserEvents(next, {
      label: label || `Modification de « ${base.title} » (${occurrenceLabel(occurrenceDate)})`,
      source,
    });
    extensionManagerRef.current?.emit('calendar:event-updated', { event: normalizedSeries });
    extensionManagerRef.current?.emit('calendar:event-created', { event: normalizedException });
    if (!silent) showFlash(`Modifié : ${normalizedException.title} · cette occurrence seulement`, { label: 'Annuler', run: handleUndo });
    return normalizedException;
  }, [commitUserEvents, handleUndo, showFlash]);

  saveOccurrenceRef.current = saveOccurrence;

  /** Removes one occurrence of a series (EXDATE), keeping the rest. */
  const deleteOccurrence = useCallback(async (seriesId, occurrenceDate) => {
    const base = eventsRef.current.find(event => event.id === seriesId);
    if (!base || !isSeriesEvent(base)) return;
    if (base.caldav?.readOnly) {
      showFlash('Cet événement provient d’un agenda en lecture seule.');
      return;
    }
    const excluded = excludeOccurrence(base, occurrenceDate);
    if (base.source === 'ics-url') {
      excluded.localOverrides = Array.from(new Set([...(base.localOverrides || []), 'exdates']));
    }
    const normalized = normalizeEvent(excluded, settingsRef.current);
    await commitUserEvents(eventsRef.current.map(event => (event.id === base.id ? normalized : event)), {
      label: `Suppression de « ${base.title} » (${occurrenceLabel(occurrenceDate)})`,
    });
    extensionManagerRef.current?.emit('calendar:event-updated', { event: normalized });
    showFlash(`Supprimé : ${base.title} · ${occurrenceLabel(occurrenceDate)}`, { label: 'Annuler', run: handleUndo });
  }, [commitUserEvents, handleUndo, showFlash]);

  const handleDeleteEvent = useCallback(async (eventId, { occurrenceDate = null } = {}) => {
    const deleted = eventsRef.current.find(e => e.id === eventId);
    if (!deleted) return;
    if (occurrenceDate && isSeriesEvent(deleted)) {
      await deleteOccurrence(eventId, occurrenceDate);
      return;
    }
    const updatedEvents = eventsRef.current.filter(e => e.id !== eventId);
    await commitUserEvents(updatedEvents, { label: `Suppression de « ${deleted.title} »` });
    showFlash(`Supprimé : ${deleted.title}`, { label: 'Annuler', run: handleUndo });
    extensionManagerRef.current?.emit('calendar:event-deleted', { eventId });
    // Remember deleted subscription events, or the next refresh would bring them back.
    if (deleted?.source === 'ics-url' && deleted.importSourceId && deleted.importKey) {
      const sources = normalizeIcsSources(settingsRef.current.icsSources || []);
      if (sources.some(source => source.id === deleted.importSourceId)) {
        await persistSettings(normalizeSettings({
          ...settingsRef.current,
          icsSources: sources.map(source => source.id === deleted.importSourceId
            ? { ...source, dismissedKeys: addDismissedIcsKey(source.dismissedKeys, deleted.importKey) }
            : source),
        }));
      }
    }
  }, [commitUserEvents, deleteOccurrence, handleUndo, persistSettings, showFlash]);

  const handleEditEvent = useCallback((event, element = null) => {
    // The clicked card morphs into the editor where View Transitions are supported:
    // it carries the editor's transition name in the "before" snapshot only.
    const card = element instanceof HTMLElement ? element : null;
    if (card) card.style.viewTransitionName = 'ct-event-morph';
    withViewTransition(() => {
      if (card) card.style.viewTransitionName = '';
      flushSync(() => {
        setSelectedEvent(event);
        setIsEventModalOpen(true);
      });
    });
  }, []);

  /** Drag, resize or keyboard move from a time grid. Moving an occurrence shifts its series. */
  /** Shifts a whole series by the occurrence's delta; `withoutId` drops a just-detached exception. */
  const moveSeries = useCallback(async (base, occurrenceDate, newStart, durationMinutes, { withoutId = null } = {}) => {
    const delta = new Date(newStart).getTime() - new Date(occurrenceDate).getTime();
    const resized = Number(durationMinutes) && Number(durationMinutes) !== Number(base.durationMinutes);
    const moved = normalizeEvent({
      ...base,
      date: new Date(new Date(base.originalDate || base.date).getTime() + delta).toISOString(),
      // Excluded occurrences move with the series.
      ...(base.exdates?.length && { exdates: base.exdates.map(time => time + delta) }),
      ...(resized && { durationMinutes: Number(durationMinutes) }),
    }, settingsRef.current);
    const next = eventsRef.current
      .filter(event => event.id !== withoutId)
      .map(event => (event.id === base.id ? moved : event));
    await commitUserEvents(next, { label: `${delta ? 'Déplacement' : 'Durée'} de « ${base.title} » (série)` });
    extensionManagerRef.current?.emit('calendar:event-updated', { event: moved });
  }, [commitUserEvents]);

  const handleMoveEvent = useCallback(async (occurrence, newStart, durationMinutes) => {
    const base = eventsRef.current.find(event => event.id === occurrence.id);
    if (!base) return;
    if (base.caldav?.readOnly) {
      showFlash('Cet événement provient d’un agenda en lecture seule.');
      return;
    }
    const when = new Date(newStart).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const duration = Number(durationMinutes) || Number(base.durationMinutes) || 60;

    if (isSeriesEvent(base)) {
      // Dragging moves what you see: this occurrence. The whole series is one click away.
      const exception = await saveOccurrence(base.id, occurrence.date, {
        date: new Date(newStart).toISOString(),
        durationMinutes: duration,
      }, { label: `Déplacement de « ${base.title} » (${occurrenceLabel(occurrence.date)})`, silent: true });
      if (!exception) return;
      showFlash(`${base.title} · ${when} · cette occurrence`, {
        label: 'Toute la série',
        run: async () => {
          await moveSeries(base, occurrence.date, newStart, duration, { withoutId: exception.id });
          showFlash(`${base.title} · toute la série déplacée`, { label: 'Annuler', run: handleUndo });
        },
      });
      return exception.id;
    }

    const delta = new Date(newStart).getTime() - new Date(occurrence.date).getTime();
    const resized = Number(durationMinutes) && Number(durationMinutes) !== Number(base.durationMinutes);
    await saveEventInternal(
      { ...base, date: new Date(new Date(base.date).getTime() + delta).toISOString(), ...(resized && { durationMinutes: Number(durationMinutes) }) },
      { label: `${delta ? 'Déplacement' : 'Durée'} de « ${base.title} »`, silent: true },
    );
    showFlash(`${base.title} · ${when}`, { label: 'Annuler', run: handleUndo });
    return base.id;
  }, [handleUndo, moveSeries, saveEventInternal, saveOccurrence, showFlash]);

  // --- CalDAV accounts (applied immediately, outside the settings form) ----
  const addCaldavAccount = useCallback(async (account, password) => {
    const normalized = normalizeCaldavAccount(account);
    await setSecret(caldavSecretKey(normalized.id), password);
    let accounts = normalizeCaldavAccounts(settingsRef.current.caldavAccounts);
    if (normalized.defaultTarget) accounts = accounts.map(item => ({ ...item, defaultTarget: false }));
    await patchSettings({ caldavAccounts: [...accounts, normalized] });
    await syncCaldavAccountById(normalized.id, { force: true, silent: false });
  }, [patchSettings, syncCaldavAccountById]);

  const updateCaldavAccount = useCallback((accountId, patch) => {
    const accounts = normalizeCaldavAccounts(settingsRef.current.caldavAccounts).map(account => {
      if (account.id === accountId) return { ...account, ...patch };
      return patch.defaultTarget ? { ...account, defaultTarget: false } : account;
    });
    return patchSettings({ caldavAccounts: accounts });
  }, [patchSettings]);

  const removeCaldavAccount = useCallback(async (accountId, { keepEvents = false } = {}) => {
    const account = normalizeCaldavAccounts(settingsRef.current.caldavAccounts).find(item => item.id === accountId);
    const nextEvents = eventsRef.current.flatMap(event => {
      if (event.caldav?.accountId !== accountId) return [event];
      if (!keepEvents) return [];
      const local = { ...event, source: 'local' };
      delete local.caldav;
      return [local];
    });
    // Removing an account never deletes anything on the server: no tombstones.
    if (nextEvents.length !== eventsRef.current.length || keepEvents) await commitEvents(nextEvents);
    forgetCaldavAccount(accountId);
    await deleteSecret(caldavSecretKey(accountId)).catch(() => {});
    await patchSettings({ caldavAccounts: normalizeCaldavAccounts(settingsRef.current.caldavAccounts).filter(item => item.id !== accountId) });
    if (account) showFlash(`Compte retiré : ${account.label}`);
  }, [commitEvents, forgetCaldavAccount, patchSettings, showFlash]);

  const geocodeText = useCallback(async (text) => {
    const { getGeocoder } = await import('./services/geocoding');
    const geocoder = await getGeocoder();
    return geocoder.geocode(text);
  }, []);

  // --- Tasks --------------------------------------------------------------
  const categoryKeys = useMemo(() => Object.keys(settings.categoryLegend || {}), [settings.categoryLegend]);

  const addTask = useCallback((parsed) => {
    const explicitDuration = parsed.tokens?.some(token => token.type === 'duration');
    const task = normalizeTask({
      title: parsed.title,
      priority: parsed.priority || 0,
      dueDate: parsed.dueDate || (parsed.hasDate ? parsed.start : null),
      estimateMinutes: explicitDuration ? parsed.durationMinutes : undefined,
      category: parsed.category,
      profile: parsed.profile || (settingsRef.current.activeProfile !== 'all' ? settingsRef.current.activeProfile : null),
      tags: parsed.tags,
    });
    updateTasks(current => [...current, task]);
    showFlash(`Tâche ajoutée : ${task.title}`);
    return task;
  }, [showFlash, updateTasks]);

  const updateTask = useCallback((task) => {
    updateTasks(current => current.map(item => (item.id === task.id ? normalizeTask(task) : item)));
  }, [updateTasks]);

  const toggleTask = useCallback((task) => {
    const done = !task.done;
    updateTasks(current => current.map(item => (item.id === task.id ? { ...item, done, doneAt: done ? new Date().toISOString() : null } : item)));
    if (done) showFlash(`Terminé : ${task.title}`);
  }, [showFlash, updateTasks]);

  const deleteTask = useCallback((task) => {
    updateTasks(current => current.filter(item => item.id !== task.id));
    showFlash(`Tâche supprimée : ${task.title}`, {
      label: 'Annuler',
      run: () => updateTasks(current => (current.some(item => item.id === task.id) ? current : [...current, task])),
    });
  }, [showFlash, updateTasks]);

  const applyTaskPlan = useCallback(async (proposals) => {
    if (!proposals.length) return;
    const created = proposals.map((proposal, index) => normalizeEvent({
      id: `task-${Date.now()}-${index}`,
      ...buildTaskBlockEvent(proposal.task, proposal.start, proposal.durationMinutes),
    }, settingsRef.current));
    await commitUserEvents([...eventsRef.current, ...created], {
      label: `Planification de ${created.length} tâche${created.length > 1 ? 's' : ''}`,
      source: 'plan',
    });
    const byTask = new Map(created.map(event => [event.taskId, event.id]));
    updateTasks(current => current.map(task => (byTask.has(task.id) ? { ...task, scheduledEventId: byTask.get(task.id) } : task)));
    showFlash(`${created.length} créneau${created.length > 1 ? 'x' : ''} ajouté${created.length > 1 ? 's' : ''} au calendrier`, { label: 'Annuler', run: handleUndo });
  }, [commitUserEvents, handleUndo, showFlash, updateTasks]);

  const planTasks = useCallback((taskIds, { horizonDays = 7 } = {}) => {
    const workHours = settingsRef.current.workHours;
    const [sh, sm] = workHours.start.split(':').map(Number);
    const [eh, em] = workHours.end.split(':').map(Number);
    const plan = planTaskBlocks(tasksRef.current, eventsRef.current, {
      now: new Date(),
      horizonDays,
      dayStartMinutes: sh * 60 + sm,
      dayEndMinutes: eh * 60 + em,
      workingDays: workHours.days,
      taskIds,
    });
    if (!plan.proposals.length) {
      showFlash('Aucun créneau libre suffisant dans vos heures de travail.');
      return;
    }
    applyTaskPlan(plan.proposals);
  }, [applyTaskPlan, showFlash, tasksRef]);

  const unscheduleTask = useCallback(async (task) => {
    const block = eventsRef.current.find(event => event.id === task.scheduledEventId);
    if (block) {
      await commitUserEvents(eventsRef.current.filter(event => event.id !== block.id), { label: `Retrait de « ${task.title} » du calendrier`, source: 'plan' });
    }
    updateTasks(current => current.map(item => (item.id === task.id ? { ...item, scheduledEventId: null } : item)));
  }, [commitUserEvents, updateTasks]);

  const openTaskBlock = useCallback((task) => {
    const block = eventsRef.current.find(event => event.id === task.scheduledEventId);
    if (block) handleEditEvent(block);
  }, [handleEditEvent]);

  // --- Focus ---------------------------------------------------------------
  const focusSession = focusData.active;
  const [focusTick, setFocusTick] = useState(0);
  const openFocus = useCallback((task = null) => {
    setFocusTaskId(task?.id || null);
    setIsFocusOpen(true);
  }, []);

  const startFocus = useCallback(({ mode, durationMinutes, taskId, label }) => {
    const session = createFocusSession({ mode, durationMinutes, taskId, label, settings: settingsRef.current.focus, now: new Date() });
    updateFocusData(current => ({ ...current, active: session }));
  }, [updateFocusData]);

  const stopFocus = useCallback(() => {
    const active = focusRef.current.active;
    if (!active) return;
    const entry = finishFocusSession(active, new Date());
    updateFocusData(current => ({ active: null, log: [...current.log, entry].slice(-3000) }));
    setIsFocusOpen(false);
    if (entry.focusMinutes > 0) showFlash(`Session enregistrée : ${entry.focusMinutes} min de concentration`);
  }, [focusRef, showFlash, updateFocusData]);

  const pauseFocus = useCallback(() => updateFocusData(current => (current.active ? { ...current, active: pauseFocusSession(current.active, new Date()) } : current)), [updateFocusData]);
  const resumeFocus = useCallback(() => updateFocusData(current => (current.active ? { ...current, active: resumeFocusSession(current.active, new Date()) } : current)), [updateFocusData]);
  const skipFocus = useCallback(() => updateFocusData(current => (current.active ? { ...current, active: skipFocusPhase(current.active, new Date()) } : current)), [updateFocusData]);

  // Phase changes are announced once, at the exact boundary (no polling).
  useEffect(() => {
    if (!focusSession || focusSession.pausedAt) return undefined;
    const state = focusStateAt(focusSession, new Date());
    if (state.done) return undefined;
    const timer = setTimeout(() => {
      const next = focusStateAt(focusSession, new Date());
      if (next.done) notifyRef.current?.('Session terminée', focusSession.label || 'Bravo, bloc de concentration terminé.', 'success');
      else if (next.phase === 'work') notifyRef.current?.('Au travail', `Cycle ${next.cycle}${focusSession.label ? ` · ${focusSession.label}` : ''}`, 'info');
      else notifyRef.current?.(next.phase === 'long-break' ? 'Grande pause' : 'Pause', 'Levez-vous, respirez, buvez un verre d’eau.', 'info');
      setFocusTick(tick => tick + 1);
    }, state.remainingMs + 250);
    return () => clearTimeout(timer);
  }, [focusSession, focusTick]);

  // --- Notes ---------------------------------------------------------------
  const todayKey = toDayKey(now);
  const dailyNote = notes.daily[todayKey] || '';
  const setDailyNote = useCallback((text) => {
    updateNotes(current => {
      const daily = { ...current.daily };
      if (text.trim()) daily[todayKey] = text;
      else delete daily[todayKey];
      return { ...current, daily };
    });
  }, [todayKey, updateNotes]);

  // --- Natural-language capture (palette, quick-capture window) ----------
  const createFromNaturalInput = useCallback(async (parsed, { source = 'user' } = {}) => {
    if (!parsed?.title && !parsed?.hasDate) return null;
    if (parsed.kind === 'task') return addTask(parsed);
    const draft = naturalInputToEvent(parsed, { fallbackStart: new Date() });
    const event = {
      id: `${Date.now()}`,
      ...draft,
      ...(!draft.profile && settingsRef.current.activeProfile !== 'all' && { profile: settingsRef.current.activeProfile }),
    };
    await saveEventInternal(event, { label: `Création de « ${event.title} »`, source, silent: true });
    const saved = eventsRef.current.find(item => item.id === event.id);
    showFlash(`Créé : ${event.title} · ${formatEventDate(event.date, settingsRef.current)}`, saved ? { label: 'Modifier', run: () => handleEditEvent(saved) } : null);
    return saved;
  }, [addTask, handleEditEvent, saveEventInternal, showFlash]);

  const openPalette = useCallback((mode = 'search') => {
    setPaletteMode(mode);
    setIsCommandPaletteOpen(true);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(current => {
      try { localStorage.setItem('caltemp-sidebar-collapsed', current ? '0' : '1'); } catch { /* storage disabled */ }
      return !current;
    });
  }, []);

  const pickDate = useCallback((date) => {
    navigate('calendar');
    setCalendarNavigation({ view: 'day', date: date.toISOString() });
  }, [navigate]);

  // System-wide quick capture: the floating window sends raw text here.
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return undefined;
    let unlisten = null;
    let cancelled = false;
    listen('caltemp-quick-capture-submit', (event) => {
      const { text, asTask } = event.payload || {};
      if (!text) return;
      const parsed = parseNaturalInput(text, { categories: Object.keys(settingsRef.current.categoryLegend || {}), now: new Date() });
      createFromNaturalInput(asTask ? { ...parsed, kind: 'task' } : parsed, { source: 'quick' });
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [createFromNaturalInput]);

  useEffect(() => {
    if (!isLoaded || !window.__TAURI_INTERNALS__) return;
    invoke('quick_capture_set_shortcut', { accelerator: settings.quickCaptureShortcut || '' })
      .catch(error => console.warn('Raccourci de capture rapide indisponible :', error));
  }, [isLoaded, settings.quickCaptureShortcut]);

  // App-wide keyboard shortcuts (single listener).
  useEffect(() => {
    const onKeyDown = (event) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const typing = isTextField(event.target);
      const overlayOpen = Boolean(document.querySelector('[aria-modal="true"]'));
      if (mod && key === 'k') {
        event.preventDefault();
        openPalette('search');
        return;
      }
      if (typing) return;
      if (mod && key === 'z' && !overlayOpen) {
        event.preventDefault();
        if (event.shiftKey) handleRedo(); else handleUndo();
        return;
      }
      if (mod && key === 'y' && !overlayOpen) {
        event.preventDefault();
        handleRedo();
        return;
      }
      if (mod && key === 'b') {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && /^[1-5]$/.test(event.key)) {
        event.preventDefault();
        navigate(SECTIONS[Number(event.key) - 1]);
        return;
      }
      if (mod || event.altKey || overlayOpen) return;
      if (key === 'n') {
        event.preventDefault();
        openPalette('create');
      } else if (key === 'f') {
        event.preventDefault();
        setIsFocusOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo, navigate, openPalette, toggleSidebar]);

  // --- Derived views ---------------------------------------------------------
  const activeProfile = currentSettings.activeProfile || 'all';
  const visibleEvents = useMemo(
    () => filterByProfile(events, activeProfile, currentSettings.profiles),
    [events, activeProfile, currentSettings.profiles],
  );
  const visibleTasks = useMemo(
    () => filterByProfile(tasks, activeProfile, currentSettings.profiles),
    [tasks, activeProfile, currentSettings.profiles],
  );
  const conflictKeys = useMemo(() => {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 3, 0);
    return conflictKeySet(detectConflicts(visibleEvents, start, end));
    // Recomputed per day, not per minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleEvents, todayKey]);
  const openTaskCount = useMemo(() => visibleTasks.filter(task => !task.done).length, [visibleTasks]);
  const selectedEventKey = isEventModalOpen ? (selectedEvent?.occurrenceKey || selectedEvent?.id || null) : null;
  const nextEvent = useMemo(() => {
    if (!isFocusOpen) return null;
    const upcoming = visibleEvents
      .filter(event => !event.allDay && new Date(event.date) > now && (!event.recurrence || event.recurrence === 'none'))
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    return upcoming[0] || null;
  }, [isFocusOpen, visibleEvents, now]);

  const handleContextMenu = (e) => {
    e.preventDefault();
    setContextMenu({
      visible: true,
      x: e.clientX,
      y: e.clientY
    });
  };

  const isBackgroundActive = currentSettings.backgroundEnabled !== false && currentSettings.appBackground;


  const handleToastSnooze = async (minutesOrMode) => {
    if (!toastNotification?.reminderItems?.length) return;
    const now = new Date();
    const updatedEvents = eventsRef.current.map(event => {
      const item = toastNotification.reminderItems.find(reminder => reminder.event.id === event.id);
      return item ? snoozeEventOccurrence(event, item.occurrenceKey, minutesOrMode, now) : event;
    });
    await commitEvents(updatedEvents);
    setToastNotification(null);
  };

  // Exports capture the calendar view: bring it on screen first.
  const ensureCalendarMounted = useCallback(async () => {
    if (calendarExportRef.current) return;
    navigate('calendar');
    await new Promise(resolve => setTimeout(resolve, 350));
  }, [navigate]);

  const handleExportPng = useCallback(async () => {
    try {
      await ensureCalendarMounted();
      const { exportElementAsPng } = await loadExportView();
      await exportElementAsPng(calendarExportRef.current, 'caltemp.png');
      notify('Export PNG', 'La vue calendrier a été exportée.', 'success');
    } catch (error) {
      console.error(error);
      notify('Export PNG', error.message || 'Impossible d’exporter la vue.', 'error');
    }
  }, [ensureCalendarMounted, notify]);

  const handleExportPdf = useCallback(async () => {
    try {
      await ensureCalendarMounted();
      const { exportElementAsPdf } = await loadExportView();
      await exportElementAsPdf(calendarExportRef.current, 'caltemp.pdf');
      notify('Export PDF', 'La vue calendrier a été exportée.', 'success');
    } catch (error) {
      console.error(error);
      notify('Export PDF', error.message || 'Impossible d’exporter la vue.', 'error');
    }
  }, [ensureCalendarMounted, notify]);

  // What Dexter's tools can do in the app (see domain/dexterTools.js).
  const dexterToolHost = useMemo(() => ({
    createId: () => Date.now().toString(),
    deleteEvent: async (eventId) => {
      await handleDeleteEvent(eventId);
      return eventsRef.current;
    },
    navigate: ({ view, date }) => {
      navigate('calendar');
      setCalendarNavigation({ view, date: date instanceof Date ? date.toISOString() : date });
    },
    openPanel: (panel, { tab, date } = {}) => {
      if (panel === 'settings') {
        setSettingsInitialTab(tab || 'general');
        setIsSettingsOpen(true);
      } else if (panel === 'reminders') {
        setIsRemindersOpen(true);
      } else if (panel === 'import') {
        openImportWizard();
      } else if (panel === 'subscriptions') {
        openIcsSubscriptions();
      } else if (panel === 'command_palette') {
        openPalette('search');
      } else if (panel === 'new_event') {
        handleAddEvent(date || new Date());
      } else if (panel === 'tasks' || panel === 'insights' || panel === 'today') {
        navigate(panel);
      } else if (panel === 'focus') {
        setIsFocusOpen(true);
      } else if (panel === 'history') {
        setIsHistoryOpen(true);
      }
    },
    patchSettings: (patch) => patchSettings(patch),
    exportView: async (format) => {
      // The export captures the calendar, which Dexter replaces on screen.
      navigate('calendar');
      await new Promise(resolve => setTimeout(resolve, 350));
      if (format === 'pdf') await handleExportPdf();
      else await handleExportPng();
    },
    syncSubscriptions: () => syncDueIcsSources({ force: true }),
  }), [handleDeleteEvent, openImportWizard, openIcsSubscriptions, handleAddEvent, patchSettings, handleExportPdf, handleExportPng, syncDueIcsSources, navigate, openPalette]);

  const patchLocalAi = useCallback((patch) => patchSettings({
    localAi: { ...(settingsRef.current.localAi || {}), ...patch },
  }), [patchSettings]);

  const patchAiProvider = useCallback((aiProvider) => patchSettings({ aiProvider }), [patchSettings]);

  // The event editor is the most used modal: fetch it once the app is idle so
  // its first opening stays instant without weighing on startup.
  useEffect(() => {
    if (!isLoaded) return undefined;
    const idle = window.requestIdleCallback || ((callback) => setTimeout(callback, 2000));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const handle = idle(() => { import("./components/EventModal"); });
    return () => cancel(handle);
  }, [isLoaded]);

  // One cheap native call at startup tells whether Dexter's local model is installed.
  useEffect(() => {
    if (!isLoaded) return undefined;
    const unsubscribe = subscribeLocalAiStatus(setLocalAiStatus);
    refreshLocalAiStatus();
    return unsubscribe;
  }, [isLoaded]);

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return undefined;

    let unlisten = null;
    let cancelled = false;

    listen('caltemp-tray-action', (event) => {
      const action = event.payload;
      if (action === 'new-event') {
        handleAddEvent(new Date());
      } else if (action === 'dexter') {
        setIsDexterOpen(true);
      } else if (action === 'reminders') {
        setIsRemindersOpen(true);
      } else if (action === 'settings') {
        setSettingsInitialTab('general');
        setIsSettingsOpen(true);
      } else if (action === 'commands') {
        openPalette('search');
      } else if (action === 'quick-capture') {
        openPalette('create');
      }
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlisten = cleanup;
    }).catch((error) => {
      console.error('Impossible d’écouter les actions de la zone de notification.', error);
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleAddEvent, openPalette, setIsDexterOpen]);

  const importCategoryOptions = useMemo(() => Object.entries(settings.categoryLegend || {}).map(([value, meta]) => ({
    value,
    label: meta.label,
    color: meta.color,
  })), [settings.categoryLegend]);
  const showImportPrompt = isLoaded
    && events.length === 0
    && !settings.importPromptDismissed
    && !isImportWizardOpen;
  const showLocalAiOffer = isLoaded
    && !showImportPrompt
    && settings.aiEnabled !== false
    && settings.aiProvider?.kind !== 'acp'
    && !settings.localAi?.offerDismissed
    && Boolean(localAiStatus?.supported)
    && !localAiStatus?.installing
    && !isModelReady(localAiStatus, settings.localAi)
    && !isDexterOpen;

  const commandActions = useMemo(() => [
    {
      id: 'new-event',
      label: 'Créer un événement (formulaire complet)',
      run: () => handleAddEvent(new Date()),
    },
    { id: 'go-today', label: 'Aller à : Aujourd’hui', shortcut: 'Mod+1', run: () => navigate('today') },
    { id: 'go-calendar', label: 'Aller à : Calendrier', shortcut: 'Mod+2', run: () => navigate('calendar') },
    { id: 'go-tasks', label: 'Aller à : Tâches', shortcut: 'Mod+3', run: () => navigate('tasks') },
    { id: 'go-insights', label: 'Aller à : Analyses et revue de la semaine', shortcut: 'Mod+4', run: () => navigate('insights') },
    { id: 'go-dexter', label: 'Demander à Dexter', shortcut: 'Mod+5', run: () => navigate('dexter') },
    { id: 'focus', label: focusData.active ? 'Afficher la session de concentration' : 'Démarrer une session de concentration', shortcut: 'F', run: () => setIsFocusOpen(true) },
    { id: 'plan-tasks', label: 'Planifier mes tâches dans les créneaux libres', run: () => planTasks(undefined) },
    { id: 'undo', label: canUndo(history) ? `Annuler : ${history.past[history.past.length - 1].label}` : 'Annuler', shortcut: 'Mod+Z', run: handleUndo },
    { id: 'history', label: 'Historique des modifications', run: () => setIsHistoryOpen(true) },
    {
      id: 'theme',
      label: currentSettings.themeMode === 'light' ? 'Passer au thème sombre' : 'Passer au thème clair',
      run: () => patchSettings({ themeMode: currentSettings.themeMode === 'light' ? 'dark' : 'light' }),
    },
    ...((currentSettings.profiles || []).map(profile => ({
      id: `profile-${profile.id}`,
      label: `Profil : ${profile.label}`,
      run: () => patchSettings({ activeProfile: profile.id }),
    }))),
    { id: 'profile-all', label: 'Profil : tout afficher', run: () => patchSettings({ activeProfile: 'all' }) },
    ...(normalizeCaldavAccounts(settings.caldavAccounts).filter(account => account.enabled).map(account => ({
      id: `caldav-${account.id}`,
      label: `Synchroniser ${account.label} (CalDAV)`,
      run: () => syncCaldavAccountById(account.id, { force: true, silent: false }),
    }))),
    {
      id: 'import-calendar',
      label: 'Importer depuis un autre agenda (Google, Outlook, Apple, ICS, CSV)',
      run: openImportWizard,
    },
    {
      id: 'import-subscribe',
      label: 'S’abonner à un agenda en ligne (lien ICS)',
      run: openIcsSubscriptions,
    },
    {
      id: 'toggle-silent',
      label: settings.notificationMode === 'silent' ? 'Désactiver le mode silencieux' : 'Activer le mode silencieux',
      run: async () => {
        const next = normalizeSettings({
          ...settings,
          notificationMode: settings.notificationMode === 'silent' ? 'normal' : 'silent',
        });
        setSettings(next);
        await saveSettings(next);
      },
    },
    {
      id: 'export-png',
      label: 'Exporter la vue en image PNG',
      run: handleExportPng,
    },
    {
      id: 'export-pdf',
      label: 'Exporter la vue en PDF',
      run: handleExportPdf,
    },
    ...((settings.routines || []).map(routine => ({
      id: `routine-${routine.id}`,
      label: `Appliquer la routine : ${routine.title}`,
      run: () => {
        const date = new Date();
        date.setHours(9, 0, 0, 0);
        handleSaveEvent({
          title: routine.title,
          date: date.toISOString(),
          category: routine.category || 'perso',
          durationMinutes: routine.durationMinutes || 60,
          reminder: true,
          recurrence: routine.recurrence || 'none',
          routineId: routine.id,
        });
      },
    }))),
    ...extensionActions,
  ], [settings, currentSettings.themeMode, currentSettings.profiles, history, focusData.active, handleAddEvent, handleSaveEvent, handleUndo, navigate, patchSettings, planTasks, syncCaldavAccountById, extensionActions, handleExportPng, handleExportPdf, openImportWizard, openIcsSubscriptions]);

  const handleRestartApp = useCallback(async () => {
    await saveRuntimeSession({
      settingsTab: 'extensions',
      calendarView,
      selectedDate: selectedDate instanceof Date ? selectedDate.toISOString() : null,
    });
    await relaunch();
  }, [calendarView, selectedDate]);
  
  const appBgStyle = isBackgroundActive ? {
    backgroundImage: `url("${resolveBackgroundImageUrl(currentSettings.appBackground)}")`,
    backgroundSize: 'cover',
    backgroundPosition: 'center'
  } : {};

  // Background state for the main outer div
  // If we have a window effect (vibrancy/mica), we MUST be transparent.
  // Otherwise, if background is disabled, we show solid dark.
  const isTransparent = (currentSettings.windowEffect && currentSettings.windowEffect !== 'none') || isBackgroundActive;

  const sharedProps = { now, settings: currentSettings };
  const sectionFallback = <div className="flex-1" />;

  return (
    <div
      onContextMenu={handleContextMenu}
      className={`ct-app flex h-screen w-screen flex-col overflow-hidden text-fg ${isTransparent ? 'bg-transparent' : 'bg-canvas'}`}
    >
      {/* App Background Image Container */}
      {isBackgroundActive && (
        <>
          <div
            className="fixed inset-0 z-[-1] bg-cover bg-center bg-no-repeat opacity-40 blur-[2px] transition-all duration-1000"
            style={appBgStyle}
          />
          <div className="fixed inset-0 z-[-1] bg-[var(--ct-scrim)]" />
        </>
      )}

      <div className="relative z-10 flex h-full w-full flex-col">
        <Titlebar
          style={currentSettings.titlebarStyle || 'macos'}
          title={focusSession ? 'Concentration en cours' : 'Caltemp'}
          notificationBadge={silentBadgeCount}
          silent={currentSettings.notificationMode === 'silent'}
          canUndo={canUndo(history)}
          canRedo={canRedo(history)}
          undoLabel={history.past[history.past.length - 1]?.label}
          redoLabel={history.future[0]?.label}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onOpenHistory={() => setIsHistoryOpen(true)}
        />

        <div className="flex min-h-0 flex-1">
          <AppSidebar
            section={section}
            onNavigate={navigate}
            collapsed={sidebarCollapsed}
            onToggleCollapsed={toggleSidebar}
            onQuickCreate={() => openPalette('create')}
            onSearch={() => openPalette('search')}
            onOpenImport={openImportWizard}
            onOpenReminders={() => setIsRemindersOpen(true)}
            onOpenSettings={() => { setSettingsInitialTab('general'); setIsSettingsOpen(true); }}
            onStartFocus={() => setIsFocusOpen(true)}
            focusSession={focusSession}
            openTaskCount={openTaskCount}
            events={visibleEvents}
            onPickDate={pickDate}
            selectedDate={selectedDate}
            profiles={currentSettings.profiles}
            activeProfile={activeProfile}
            onProfileChange={(profileId) => patchSettings({ activeProfile: profileId })}
          />

          <main
            className={`relative flex min-w-0 flex-1 flex-col overflow-hidden ${isTransparent ? 'bg-[color-mix(in_oklch,var(--ct-bg)_78%,transparent)]' : 'bg-bg'}`}
            aria-label="Contenu principal"
          >
            {section === 'today' && (
              <TodayView
                {...sharedProps}
                events={visibleEvents}
                tasks={visibleTasks}
                conflictKeys={conflictKeys}
                selectedKey={selectedEventKey}
                dailyNote={dailyNote}
                onDailyNoteChange={setDailyNote}
                onOpenEvent={handleEditEvent}
                onMoveEvent={handleMoveEvent}
                onCreateEvent={handleAddEvent}
                onToggleTask={toggleTask}
                onPlanDay={(taskIds) => planTasks(taskIds, { horizonDays: 1 })}
                onStartFocus={openFocus}
                onOpenTasks={() => navigate('tasks')}
                onOpenDexter={currentSettings.aiEnabled !== false ? () => navigate('dexter') : null}
              />
            )}

            {section === 'calendar' && (
              <div ref={calendarExportRef} className="relative flex flex-1 flex-col overflow-hidden">
                <CalendarView
                  events={visibleEvents}
                  settings={currentSettings}
                  showHolidays={currentSettings.showHolidays !== false}
                  showNamedays={currentSettings.showNamedays !== false}
                  onAddEvent={handleAddEvent}
                  onViewChange={setCalendarView}
                  onEditEvent={handleEditEvent}
                  onDeleteEvent={handleDeleteEvent}
                  onMoveEvent={handleMoveEvent}
                  conflictKeys={conflictKeys}
                  selectedEventKey={selectedEventKey}
                  onSettingsPatch={patchSettings}
                  navigationRequest={calendarNavigation}
                />
              </div>
            )}

            {section === 'tasks' && (
              <Suspense fallback={sectionFallback}>
                <TasksView
                  {...sharedProps}
                  tasks={visibleTasks}
                  events={events}
                  categories={categoryKeys}
                  onAddTask={addTask}
                  onUpdateTask={updateTask}
                  onDeleteTask={deleteTask}
                  onToggleTask={toggleTask}
                  onApplyPlan={applyTaskPlan}
                  onUnschedule={unscheduleTask}
                  onStartFocus={openFocus}
                  onOpenBlock={openTaskBlock}
                />
              </Suspense>
            )}

            {section === 'insights' && (
              <Suspense fallback={sectionFallback}>
                <InsightsView
                  {...sharedProps}
                  events={visibleEvents}
                  tasks={visibleTasks}
                  focusLog={focusData.log}
                  onPlanTasks={() => planTasks(undefined)}
                  onStartFocus={() => setIsFocusOpen(true)}
                />
              </Suspense>
            )}

            {isDexterOpen && (
              <Suspense fallback={sectionFallback}>
                <Dexter
                  isOpen={isDexterOpen}
                  onClose={() => setIsDexterOpen(false)}
                  settings={currentSettings}
                  events={events}
                  tasks={tasks}
                  appContext={{
                    section: previousSectionRef.current,
                    selectedDate,
                    activeProfile,
                    profiles: currentSettings.profiles,
                    focusSession,
                    now,
                  }}
                  onAddEvent={(event) => saveEventInternal(event, { source: 'dexter' })}
                  onOpenSettingsTab={(tab) => {
                    setSettingsInitialTab(tab || 'general');
                    setIsSettingsOpen(true);
                  }}
                  onExportPng={handleExportPng}
                  onExportPdf={handleExportPdf}
                  toolHost={dexterToolHost}
                  onLocalAiChange={patchLocalAi}
                  onAiProviderChange={patchAiProvider}
                />
              </Suspense>
            )}

            {(section === 'today' || section === 'calendar') && (
              <>
                {showImportPrompt && (
                  <div className="absolute bottom-5 right-5 z-20 flex max-w-sm items-start gap-3 rounded-[12px] bg-surface p-4 shadow-ct-lg">
                    <div className="rounded-[9px] bg-ember-soft p-2 text-ember">
                      <CalendarArrowDown size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold text-fg">Vous venez d’un autre agenda ?</div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
                        Importez Google Agenda, Outlook, Apple ou Proton en une minute : vos événements, catégories et rappels.
                      </p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={openImportWizard}
                          className="ct-press rounded-[7px] bg-ember px-3 py-1.5 text-[12.5px] font-medium text-ember-fg hover:brightness-110"
                        >
                          Importer mes événements
                        </button>
                        <button
                          type="button"
                          onClick={() => patchSettings({ importPromptDismissed: true })}
                          className="rounded-[7px] px-3 py-1.5 text-[12.5px] text-fg-subtle hover:bg-hover hover:text-fg"
                        >
                          Plus tard
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchSettings({ importPromptDismissed: true })}
                      className="rounded-[6px] p-1 text-fg-subtle hover:bg-hover hover:text-fg"
                      title="Masquer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
                {showLocalAiOffer && (
                  <div className="absolute bottom-5 right-5 z-20 flex max-w-sm items-start gap-3 rounded-[12px] bg-surface p-4 shadow-ct-lg">
                    <div className="rounded-[9px] bg-ember-soft p-2 text-ember">
                      <HardDrive size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold text-fg">Installer Dexter hors ligne ?</div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
                        Un petit modèle d’IA (≈ 1 Go) tourne sur votre ordinateur avec llama.cpp : vos événements restent privés.
                        Il n’occupe la mémoire que lorsque vous utilisez Dexter.
                      </p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => setIsDexterOpen(true)}
                          className="ct-press rounded-[7px] bg-ember px-3 py-1.5 text-[12.5px] font-medium text-ember-fg hover:brightness-110"
                        >
                          Choisir et installer
                        </button>
                        <button
                          type="button"
                          onClick={() => patchLocalAi({ offerDismissed: true })}
                          className="rounded-[7px] px-3 py-1.5 text-[12.5px] text-fg-subtle hover:bg-hover hover:text-fg"
                        >
                          Plus tard
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {flash && (
              <div
                key={flash.id}
                role="status"
                className="ct-rise pointer-events-auto absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-[10px] bg-surface-3 py-2 pl-3.5 pr-2 text-[13px] text-fg shadow-ct-lg"
              >
                <span className="max-w-[520px] truncate">{flash.text}</span>
                {flash.action && (
                  <button
                    type="button"
                    onClick={() => { flash.action.run(); setFlash(null); }}
                    className="rounded-[6px] px-2 py-0.5 text-[12.5px] font-medium text-ember hover:bg-hover"
                  >
                    {flash.action.label}
                  </button>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {currentSettings.unsplashAttribution && (
        <div className="absolute bottom-4 right-4 z-20">
          <span className="text-xs text-[#ffffffb3] bg-[#00000066] px-2 py-1 rounded-md backdrop-blur-md border border-[#ffffff14] shadow-lg">
            Photo by <a href={`${currentSettings.unsplashAttribution.link}?utm_source=caltemp&utm_medium=referral`} target="_blank" rel="noreferrer" className="text-[#fff] hover:underline">{currentSettings.unsplashAttribution.name}</a> on <a href="https://unsplash.com/?utm_source=caltemp&utm_medium=referral" target="_blank" rel="noreferrer" className="text-[#fff] hover:underline">Unsplash</a>
          </span>
        </div>
      )}

      {hasOpenedEventModal && (
        <Suspense fallback={null}>
          <EventModal
            isOpen={isEventModalOpen}
            onClose={() => { setIsEventModalOpen(false); setEditorDuration(null); }}
            onSave={handleSaveEvent}
            onDelete={handleDeleteEvent}
            initialDate={selectedDate}
            initialDurationMinutes={editorDuration}
            initialEvent={selectedEvent}
            settings={currentSettings}
            events={events}
          />
        </Suspense>
      )}

      {hasOpenedSettings && (
      <Suspense fallback={null}>
      <SettingsModal
        isOpen={isSettingsOpen}
        events={events}
        osType={osType}
        initialActiveTab={settingsInitialTab}
        onImportEvents={handleImportEvents}
        onOpenImportWizard={openImportWizard}
        installedExtensions={installedExtensions}
        extensionErrors={extensionErrors}
        onRefreshExtensions={refreshExtensions}
        onRequestRestart={handleRestartApp}
        onSyncIcsSource={syncIcsSourceById}
        onAddAndSyncIcsSource={addAndSyncIcsSource}
        onToggleIcsSource={toggleIcsSource}
        onRemoveIcsSource={removeIcsSourceById}
        onLocalAiChange={patchLocalAi}
        caldavAccounts={normalizeCaldavAccounts(settings.caldavAccounts)}
        caldavFetcher={getIcsFetcher()}
        onCaldavAdd={addCaldavAccount}
        onCaldavUpdate={updateCaldavAccount}
        onCaldavRemove={removeCaldavAccount}
        onCaldavSync={(accountId) => syncCaldavAccountById(accountId, { force: true, silent: false })}
        geocode={geocodeText}
        onClose={() => {
          setPreviewSettings(null);
          // Revert window effect if needed
          if (settings.windowEffect) {
            invoke('set_window_effect', { effect: getCompatibleWindowEffect(settings.windowEffect, osType) });
          }
          setIsSettingsOpen(false);
        }}
        settings={settings}
        onPreview={setPreviewSettings}
        onSave={async (newSettings) => {
          const normalizedSettings = normalizeSettings({
            ...newSettings,
            // The form's copy of the sources may predate the latest background syncs.
            icsSources: mergeIcsSyncState(newSettings.icsSources || [], settingsRef.current.icsSources || []),
            // CalDAV accounts are edited live, never through the form copy.
            caldavAccounts: settingsRef.current.caldavAccounts,
            windowEffect: getCompatibleWindowEffect(newSettings.windowEffect, osType),
          });
          settingsRef.current = normalizedSettings;
          setSettings(normalizedSettings);
          setPreviewSettings(null);
          
          try {
            await saveSettings(normalizedSettings);
            // Re-apply window effect to ensure persistence
            if (normalizedSettings.windowEffect) {
              await invoke('set_window_effect', { effect: getCompatibleWindowEffect(normalizedSettings.windowEffect, osType) });
            }
            configureSounds(normalizedSettings.soundConfig || {});
            extensionManagerRef.current?.emit('settings:changed', { settings: normalizedSettings });
          } catch (e) {
            console.error("Failed to save settings:", e);
            throw e;
          }

          setIsSettingsOpen(false);
        }}
      />
      </Suspense>
      )}

      {isImportWizardOpen && (
        <Suspense fallback={null}>
          <CalendarImportWizard
            isOpen={isImportWizardOpen}
            onClose={() => setIsImportWizardOpen(false)}
            existingEvents={events}
            categoryOptions={importCategoryOptions}
            onImport={async (importedEvents, importOptions) => {
              const stats = await handleImportEvents(importedEvents, importOptions);
              if (!settingsRef.current.importPromptDismissed) patchSettings({ importPromptDismissed: true });
              return stats;
            }}
            onOpenSubscriptions={openIcsSubscriptions}
          />
        </Suspense>
      )}

      <NotificationToast
        notification={toastNotification}
        onClose={() => setToastNotification(null)}
        onSnooze={handleToastSnooze}
      />

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        actions={commandActions}
        events={visibleEvents}
        categories={categoryKeys}
        mode={paletteMode}
        onCreate={(parsed) => createFromNaturalInput(parsed)}
        onOpenEvent={(event) => handleEditEvent(event)}
      />

      {(isFocusOpen || focusSession) && (
        <Suspense fallback={null}>
          <FocusMode
            open={isFocusOpen}
            session={focusSession}
            settings={currentSettings.focus}
            tasks={visibleTasks}
            nextEvent={nextEvent}
            initialTaskId={focusTaskId}
            onStart={startFocus}
            onPause={pauseFocus}
            onResume={resumeFocus}
            onSkip={skipFocus}
            onStop={stopFocus}
            onClose={() => setIsFocusOpen(false)}
            onAmbientChange={(patch) => patchSettings({ focus: { ...settingsRef.current.focus, ...patch } })}
          />
        </Suspense>
      )}

      {isHistoryOpen && (
        <Suspense fallback={null}>
          <HistoryPanel
            open={isHistoryOpen}
            history={history}
            onClose={() => setIsHistoryOpen(false)}
            onRevert={handleRevertEntry}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        </Suspense>
      )}

      {extensionGallery && (
        <Suspense fallback={null}>
          <ExtensionGalleryModal
            gallery={extensionGallery}
            onClose={() => setExtensionGallery(null)}
          />
        </Suspense>
      )}

      {hasOpenedReminders && (
        <Suspense fallback={null}>
          <RemindersModal
            isOpen={isRemindersOpen}
            onClose={() => setIsRemindersOpen(false)}
            events={events}
            onDeleteEvent={handleDeleteEvent}
            settings={currentSettings}
          />
        </Suspense>
      )}

      <ContextMenu
        x={contextMenu.x}
        y={contextMenu.y}
        visible={contextMenu.visible}
        onClose={() => setContextMenu({ ...contextMenu, visible: false })}
        onSettings={() => {
          setSettingsInitialTab('general');
          setIsSettingsOpen(true);
        }}
        onNewEvent={handleAddEvent}
        onToggleDexter={() => setIsDexterOpen(true)}
        onOpenReminders={() => setIsRemindersOpen(true)}
        onOpenCommandPalette={() => openPalette('search')}
      />
    </div>
  );
}

export default App;
