# Caltemp design system — « Graphite & Ember »

Caltemp is a desktop calendar. Its look should feel like a native tool:
quiet graphite surfaces, sharp typography, one warm accent, and movement
that explains what changed. It should not look like a website.

The source of truth is `src/styles/design-system.css`. The tokens are CSS
variables, so the React app, themes, extensions and the WebView all read
the same values. Motion constants are mirrored in `src/lib/motion.js`.

## Principles

1. **One accent.** Ember (`--ct-ember`) marks the present (the now line),
   focus, the primary action and the current selection. Everything else is
   graphite. Event colours come from the user's categories, never from
   the chrome.
2. **Depth from light, not from blur.** Surfaces get lighter as they come
   closer to the user (`canvas → bg → panel → surface → surface-2 →
   surface-3`). Use hairlines (`--ct-line`) and shadows (`--ct-shadow-*`).
   Do not use frosted glass, except for the scrim behind dialogs.
3. **Few cards.** Lists are rows (`.ct-row`), sections are separated by
   hairlines, and only real objects (events, dialogs, popovers) get a
   container.
4. **Motion explains.** Every animation answers one question: where did it
   come from, or where did it go? Nothing loops for decoration.
5. **Keyboard first.** Every action is reachable from the command palette
   (Ctrl/⌘ K). The main actions have shortcuts, and focus rings are always
   visible.

## Colour tokens

| Token | Dark | Light | Use |
|---|---|---|---|
| `--ct-canvas` | `#0b0b0d` | `#f4f3f0` | window background, titlebar |
| `--ct-bg` | `#0e0e11` | `#f9f8f6` | main content |
| `--ct-panel` | `#111114` | `#f1f0ec` | sidebar, side sheets |
| `--ct-surface` / `-2` / `-3` | `#16161a` / `#1c1c21` / `#232329` | `#fff` / `#f6f5f2` / `#ecebe7` | raised controls, inputs, chips |
| `--ct-line` / `--ct-line-strong` | white 7 % / 13 % | ink 8.5 % / 15 % | hairlines, borders |
| `--ct-fg` / `-muted` / `-subtle` / `-faint` | `#ececee` → `#4b4b53` | `#1a1916` → `#b9b6af` | text, from primary to disabled |
| `--ct-ember` | `oklch(0.7 0.18 42)` | `oklch(0.62 0.19 38)` | accent; the user can override it with `--caltemp-accent` |
| `--ct-danger` / `warning` / `success` / `info` | oklch | oklch | states only |

Tailwind maps these to utilities through `@theme inline`: `bg-canvas`,
`bg-panel`, `bg-surface(-2|-3)`, `bg-hover`, `bg-pressed`, `text-fg(-muted|-subtle|-faint)`,
`border-line(-strong)`, `bg-ember`, `text-ember-fg`, `bg-ember-soft`,
`shadow-ct-sm|md|lg`, `ease-ct-out|in-out|spring`.

**Legacy bridge.** Older components were written white-on-black
(`text-white`, `bg-white/10`). In the light theme, `--color-white` and
`--color-black` are swapped, and pale tints become deep tints. This keeps
not-yet-migrated screens readable. New code must use the semantic
utilities instead.

**Event colours.** `.ct-event` mixes the event colour (`--ev`) into the
surface at `--ct-event-tint` (15 % dark, 13 % light), with a 3 px leading
bar in the full colour. This keeps contrast stable in both themes.

## Typography

- The typeface is Vins Sans Pro, bundled locally. Always use
  `--caltemp-font-sans` / `--caltemp-font-mono` (`font-sans`,
  `font-mono`). Optical sizing is on, so headings need no display face.
- Scale: 11 px eyebrows (`.ct-eyebrow`, uppercase, tracking 0.08em) ·
  12–13 px for UI · 14 px for body · 18–20 px for section titles ·
  28–34 px for view titles (weight 600, tracking −0.02em).
- Numbers use `.ct-num` (tabular figures) wherever they line up: times,
  durations, counters.

## Spacing, radius, layout

- The spacing grid is 4 px, and controls are 28/32/36 px tall.
- Radii: `--ct-radius-xs` 5 · `sm` 7 · `default` 10 · `lg` 14 (dialogs).
- Titlebar is 40 px (`--ct-titlebar-h`), with the drag region on empty
  space only. The sidebar is 232 px wide and collapsible (Ctrl/⌘ B).

## Components (CSS layer `components`)

The component classes live in `@layer components`, so Tailwind utilities
on the same element always win. That includes `absolute`, which positions
events in the time grid.

| Class | Role |
|---|---|
| `.ct-app` | root surface, font and colour |
| `.ct-row` | list row with hover and selected states |
| `.ct-event`, `.ct-event-ghost` | event chip and its drag preview |
| `.ct-now-line`, `.ct-now-dot` | present-time indicator |
| `.ct-kbd` | keyboard hint |
| `.ct-scrim`, `.ct-sheet` | dialog backdrop and container |
| `.ct-eyebrow`, `.ct-num`, `.ct-hairline`, `.ct-dot` | typographic helpers |
| `.ct-rise`, `.ct-fade`, `.ct-slide-in`, `.ct-skeleton` | entrance animations, loading state |
| `.ct-drag`, `.ct-no-drag` | window drag regions |

React building blocks:
- Shell: `components/shell/AppSidebar.jsx` and `Titlebar`.
- Views: `components/views/` (Today, Tasks, Insights) and `CalendarView`
  (year/month/week/day/map).
- Overlays: `CommandPalette`, `FocusMode`, `HistoryPanel`, `EventModal`,
  `SettingsModal`.
- Settings tabs: `components/settings/` (Organisation, CalDAV).

## Motion

| Token | Value | Use |
|---|---|---|
| `--ct-dur-instant` | 90 ms | press feedback |
| `--ct-dur-fast` | 140 ms | hover, toggles |
| `--ct-dur` | 200 ms | popovers, fades |
| `--ct-dur-slow` | 320 ms | sheets, view changes |
| `--ct-dur-cinematic` | 560 ms | focus-mode entrance, briefing |
| `--ct-ease-out` | `cubic-bezier(.22,1,.36,1)` | default |
| `--ct-ease-spring` | `cubic-bezier(.34,1.4,.64,1)` | drops, small confirmations |

- **Shared element.** Opening an event morphs its card into the editor
  with the View Transitions API (`view-transition-name: ct-event-morph`,
  `flushSync` in `App.jsx`). Where the API is missing, the editor simply
  fades in.
- **Drag and drop.** The grid shows a ghost (`.ct-event-ghost`) snapped to
  15 min. The keyboard alternative is Alt + ↑/↓ (15 min) and Alt + ←/→
  (one day) on a focused event.
- **Library choice.** Motion is done with CSS and View Transitions first.
  `framer-motion` (Motion) is already a dependency and stays inside lazy
  chunks. GSAP is not used: its "standard no-charge" license is not
  MIT-compatible, and CSS plus View Transitions cover the same needs
  without a dependency in the startup path.
- **Reduced motion.** `useAppearance` sets `data-motion="reduce"` from the
  OS or from Settings › Organisation › Animations. Every animation and
  view transition then collapses to an instant change.

## Themes and accessibility

- `data-theme="dark|light"` is set by `useAppearance` (system, light or
  dark) and mirrored to `localStorage['caltemp-theme']`, so the
  quick-capture window opens in the right theme without a flash.
- `prefers-contrast: more` strengthens lines and text.
- Focus rings: 2 px ember outline (`:focus-visible`).
- Segmented controls use `role="radio"` / `aria-checked`, and dialogs use
  `aria-modal`. While a dialog is open, the global single-key shortcuts
  are ignored.

## Voice

UI text is in French: short, concrete, without exclamation marks. Write
« Planifier ces 3 tâches aujourd’hui », not « Optimisez votre journée ! ».
Errors say what happened and what to do next.
