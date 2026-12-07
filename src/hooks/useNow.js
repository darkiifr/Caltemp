import { useEffect, useState } from 'react';

/**
 * Current time, refreshed on the minute boundary while the window is visible.
 * Hidden windows stop ticking (no wake-ups), and catch up when shown again.
 */
export function useNow(enabled = true) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return undefined;
    let timeoutId;
    const schedule = () => {
      clearTimeout(timeoutId);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timeoutId = setTimeout(schedule, 60000 - (current.getSeconds() * 1000 + current.getMilliseconds()) + 30);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [enabled]);
  return now;
}
