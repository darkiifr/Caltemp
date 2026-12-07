import { readTextFile, writeTextFile, exists, mkdir, BaseDirectory } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { normalizeEvents, normalizeSettings } from '../domain/events';
// import { appDataDir } from '@tauri-apps/api/path';

const EVENTS_FILE = 'events.json';
const SETTINGS_FILE = 'settings.json';
let portableModePromise;

async function isPortableMode() {
    if (!window.__TAURI_INTERNALS__) return false;
    if (!portableModePromise) {
        portableModePromise = invoke('is_portable_mode')
            .catch(error => {
                console.error('Failed to detect portable mode:', error);
                return false;
            });
    }
    return portableModePromise;
}

// Crash-safe native storage (temp file + fsync + rename, `.bak` recovery).
// Older native builds without these commands fall back to the fs plugin.
let nativeDataFiles = true;
let recoveredFiles = [];

export function consumeRecoveredFiles() {
    const files = recoveredFiles;
    recoveredFiles = [];
    return files;
}

async function readDataFile(fileName) {
    if (await isPortableMode()) {
        return invoke('read_portable_data_file', { fileName });
    }

    if (nativeDataFiles) {
        try {
            const result = await invoke('data_file_read', { fileName });
            if (result?.recovered) recoveredFiles.push(fileName);
            return result?.content ?? null;
        } catch (error) {
            if (!String(error).includes('not found') && !String(error).includes('non autorisé')) {
                console.warn(`Native read failed for ${fileName}, using fs plugin:`, error);
            }
            nativeDataFiles = !String(error).includes('not found');
        }
    }

    const fileExists = await exists(fileName, { baseDir: BaseDirectory.AppData });
    if (!fileExists) return null;
    return readTextFile(fileName, { baseDir: BaseDirectory.AppData });
}

async function writeDataFile(fileName, content) {
    if (await isPortableMode()) {
        await invoke('write_portable_data_file', { fileName, content });
        return;
    }

    if (nativeDataFiles) {
        try {
            await invoke('data_file_write', { fileName, content });
            return;
        } catch (error) {
            console.warn(`Native write failed for ${fileName}, using fs plugin:`, error);
            nativeDataFiles = !String(error).includes('not found');
        }
    }

    await ensureDir();
    await writeTextFile(fileName, content, { baseDir: BaseDirectory.AppData });
}

// Helper to ensure directory exists
async function ensureDir() {
    try {
        const dirExists = await exists('', { baseDir: BaseDirectory.AppData });
        if (!dirExists) {
            await mkdir('', { baseDir: BaseDirectory.AppData, recursive: true });
        }
    } catch (e) {
        console.error("Error ensuring directory:", e);
    }
}

export async function loadEvents() {
    try {
        const content = await readDataFile(EVENTS_FILE);

        if (!content) {
            return [];
        }

        return normalizeEvents(JSON.parse(content));
    } catch (error) {
        console.error('Failed to load events:', error);
        return [];
    }
}

export async function saveEvents(events) {
    try {
        await writeDataFile(EVENTS_FILE, JSON.stringify(events, null, 2));
    } catch (error) {
        console.error('Failed to save events:', error);
        throw error;
    }
}

export async function loadSettings() {
    try {
        const content = await readDataFile(SETTINGS_FILE);

        if (!content) {
            return normalizeSettings({
                startMinimized: false,
            });
        }

        return normalizeSettings(JSON.parse(content));
    } catch (error) {
        console.error('Failed to load settings:', error);
        return normalizeSettings({});
    }
}

export async function saveSettings(settings) {
    try {
        await writeDataFile(SETTINGS_FILE, JSON.stringify(settings, null, 2));
    } catch (error) {
        console.error('Failed to save settings:', error);
        throw error;
    }
}

// Coalesced writer: bursts of updates (ICS syncs, reminder marks, edits) end up
// as at most one write in flight plus one pending, always of the newest state,
// so an older snapshot can never land on disk after a newer one.
let pendingEvents = null;
let eventsWriteLoop = null;

export function saveEventsLatest(events) {
    pendingEvents = events;
    if (!eventsWriteLoop) {
        eventsWriteLoop = (async () => {
            let lastError = null;
            try {
                while (pendingEvents) {
                    const snapshot = pendingEvents;
                    pendingEvents = null;
                    try {
                        await saveEvents(snapshot);
                        lastError = null;
                    } catch (error) {
                        lastError = error;
                    }
                }
            } finally {
                eventsWriteLoop = null;
            }
            if (lastError) throw lastError;
        })();
    }
    return eventsWriteLoop;
}

export async function loadDataJson(fileName, fallback = null) {
    try {
        const content = await readDataFile(fileName);
        return content ? JSON.parse(content) : fallback;
    } catch (error) {
        console.error(`Failed to load ${fileName}:`, error);
        return fallback;
    }
}

export async function saveDataJson(fileName, value) {
    await writeDataFile(fileName, JSON.stringify(value));
}

// Coalesced JSON writers for the other data files (tasks, focus log, history...).
const latestWriters = new Map();

export function saveDataJsonLatest(fileName, value) {
    let writer = latestWriters.get(fileName);
    if (!writer) {
        writer = { pending: undefined, loop: null };
        latestWriters.set(fileName, writer);
    }
    writer.pending = value;
    if (!writer.loop) {
        writer.loop = (async () => {
            let lastError = null;
            try {
                while (writer.pending !== undefined) {
                    const snapshot = writer.pending;
                    writer.pending = undefined;
                    try {
                        await saveDataJson(fileName, snapshot);
                        lastError = null;
                    } catch (error) {
                        lastError = error;
                    }
                }
            } finally {
                writer.loop = null;
            }
            if (lastError) throw lastError;
        })();
    }
    return writer.loop;
}
