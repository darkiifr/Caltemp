/**
 * Motion language (see DESIGN.md › Motion).
 *
 * - CSS handles entrances/hover in the startup chunk (no JS cost).
 * - framer-motion ("Motion") drives fluid interactions in lazily loaded
 *   surfaces; use these presets so durations and curves stay consistent.
 * - The View Transitions API gives shared-element morphs (event chip → editor)
 *   natively in WebView2 and WebKit; it is skipped when unsupported or when
 *   reduced motion is on.
 */

export const DURATION = { instant: 0.09, fast: 0.14, base: 0.2, slow: 0.32, cinematic: 0.56 };
export const EASE_OUT = [0.22, 1, 0.36, 1];
export const EASE_IN_OUT = [0.65, 0, 0.35, 1];
export const SPRING = { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 };
export const SPRING_SOFT = { type: 'spring', stiffness: 260, damping: 30 };

export const fadeRise = {
  initial: { opacity: 0, y: 6, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.slow, ease: EASE_OUT } },
  exit: { opacity: 0, y: 4, scale: 0.99, transition: { duration: DURATION.fast, ease: EASE_OUT } },
};

export const sheet = {
  initial: { opacity: 0, y: 10, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1, transition: SPRING },
  exit: { opacity: 0, y: 6, scale: 0.985, transition: { duration: DURATION.fast } },
};

export function prefersReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce') return true;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * Runs `update` inside a view transition when available. Elements sharing a
 * `view-transition-name` before and after the update morph into each other.
 */
export function withViewTransition(update) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function' || prefersReducedMotion()) {
    update();
    return null;
  }
  try {
    return document.startViewTransition(() => {
      // Flush React synchronously so the "after" snapshot is the new UI.
      update();
    });
  } catch {
    update();
    return null;
  }
}

/** Stable, CSS-safe view-transition-name for an element. */
export function transitionName(prefix, id) {
  return `${prefix}-${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}
