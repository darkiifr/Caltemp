import { useCallback, useEffect, useRef, useState } from 'react';
import { loadDataJson, saveDataJsonLatest } from '../services/fileManager';

const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

/**
 * A JSON document in AppData, loaded once and written back (coalesced) on
 * every change. `ref` always holds the latest value for async flows.
 */
export function usePersistentJson(fileName, { initial, deserialize = (raw) => raw, serialize = (value) => value } = {}) {
  const [value, setValue] = useState(initial);
  const [loaded, setLoaded] = useState(!isTauri());
  const ref = useRef(initial);
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;

  useEffect(() => {
    if (!isTauri()) return undefined;
    let cancelled = false;
    loadDataJson(fileName, null).then((raw) => {
      if (cancelled) return;
      const next = raw == null ? initial : deserialize(raw);
      ref.current = next;
      setValue(next);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // Loaded once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName]);

  const update = useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(ref.current) : updater;
    if (next === ref.current) return next;
    ref.current = next;
    setValue(next);
    if (isTauri()) {
      saveDataJsonLatest(fileName, serializeRef.current(next)).catch(error => console.error(`Failed to save ${fileName}:`, error));
    }
    return next;
  }, [fileName]);

  return [value, update, { loaded, ref }];
}
