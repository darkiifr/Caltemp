# Caltemp — implementation checklist

Tracks the "premium, local-first desktop calendar" overhaul. Order follows
priority: data safety first, then the shell, then features.

Legend: `[x]` done · `[~]` partial (see note) · `[ ]` not started

## 0. Audit and foundations
- [x] Repository audit (AGENTS.md, features, technical debt).
- [x] Design system « Graphite & Ember »: tokens, light/dark,
  `@layer components`, motion tokens (`src/styles/design-system.css`,
  `DESIGN.md`).
- [x] Reduced motion (system or forced) and `prefers-contrast`.
- [x] Dead code removed: `Sidebar.jsx`, `Editor.jsx`, `AudioPlayer.jsx`.
- [x] Migration from npm to pnpm.

## 1. Data safety (Rust)
- [x] Atomic writes with a backup copy and automatic recovery
  (`data_file_read` / `data_file_write`, `src-tauri/src/native.rs`). The
  user gets a notice when a file was recovered.
- [x] Secrets (CalDAV passwords) in the OS keychain (`secret_*`), never in
  JSON.
- [x] Portable mode kept.

## 2. Shell and navigation
- [x] Sections: Aujourd’hui / Calendrier / Tâches / Analyses / Dexter.
  Ctrl/⌘ 1–5 switches between them; Ctrl/⌘ B collapses the sidebar.
- [x] Titlebar with drag regions and native window controls.
- [x] Command palette (Ctrl/⌘ K): navigation, actions, event search,
  creation mode.
- [x] System-wide quick capture: a global shortcut (configurable) opens a
  dedicated window, which sends to the main window via `emitTo`. Also
  available from the tray.
- [x] Undo/redo (Ctrl/⌘ Z, Ctrl/⌘ Shift Z, Ctrl/⌘ Y) and the history panel
  with restore.

## 3. Calendar
- [x] Year/month/week/day/map views restyled, with the now line.
- [x] Event drag and drop (move/resize, 15 min snap) and keyboard moves
  (Alt + arrows).
- [x] Card-to-editor shared-element transition (View Transitions).
- [x] Conflict detection, shown in the grid and in the Today view.
- [x] Event editor: profile, travel time, CalDAV target, Escape to close.
- [~] Moving one occurrence of a recurring event moves the whole series
  (the user is told). Per-occurrence exceptions are not yet editable in
  the grid.

## 4. Today, briefing, timeline
- [x] Continuous daily timeline, with free slots and the now line.
- [x] Daily briefing (first event, departures, load, open tasks), which
  can be turned off.
- [x] Availability suggestions (free slots within work hours).
- [x] Daily note, saved in `notes.json`.

## 5. Tasks and scheduling
- [x] Tasks with priority, estimate, due date and notes (`tasks.json`).
- [x] Natural-language entry (« Rapport client demain 2h !haute »).
- [x] Smart time blocking: shows a preview of the proposed blocks, then
  applies them. Respects work hours, existing events and due dates;
  overdue tasks are placed as soon as possible.
- [x] Task blocks stay linked to their task (reconciled when an event
  moves or is deleted).

## 6. Focus
- [x] Focus sessions: Pomodoro or a single block, with an intention and
  a linked task.
- [x] Ambient sound (procedural rain, brown noise, café; WebAudio, no
  assets).
- [x] Reminders are silenced during work phases (except departures), and
  a notification marks each phase boundary.
- [x] Session log feeds the analytics.

## 7. Analytics and reviews
- [x] Local analytics, by week or month: time by category and by profile,
  weekday load, hour heatmap, focus time.
- [x] Weekly review: observations and suggestions computed locally.

## 8. Synchronisation
- [x] Natural-language event creation (palette, quick capture, Dexter).
- [x] Bidirectional CalDAV: discovery, pull (ETag/ctag), push of dirty
  events, deletions through tombstones, read-only calendars.
  Conflicts follow the rule "the user's edit made during a sync wins".
  Sync runs on a per-account interval and is slowed down while the
  window is hidden.
- [x] RFC 5545-compliant ICS export; ICS subscriptions kept.
- [x] Travel-time reminders (home address geocoded on demand; departure
  computed from the mode and travel time).

## 9. Profiles
- [x] Work/personal profiles (and custom ones): colours, categories,
  filter in the sidebar and the palette, default profile for CalDAV
  accounts.

## 10. Dexter
- [x] App context in the system prompt (section, selected day, profile,
  focus session, open tasks).
- [x] Previews of consequential actions (event card in the confirmation),
  with confirmation required before deleting.
- [x] Changes made by Dexter go into the history (source `dexter`) and
  can be undone.

## 11. Remaining work
- [~] Some legacy bodies still use the light-theme bridge classes
  (`bg-white/5`, `text-gray-400`) and should move to semantic tokens:
  `DayDetails`, `RemindersModal`, `MarketplacePanel`, the inside of some
  Settings tabs, and the body of `EventModal`. They are readable in both
  themes thanks to the bridge.
- [ ] Not added on purpose: shadcn/ui, Animate UI, Motion Primitives and
  GSAP. The existing Radix-style components and CSS/View Transitions
  cover the needs without new startup-path dependencies; see `DESIGN.md`.
- [~] Domain logic moved to Rust is limited to I/O, secrets and the
  global shortcut. Scheduling and analytics stay in JS (fast enough for
  calendars of this size, and covered by the tests).
- [ ] The overhaul was checked visually in the browser with a mocked
  Tauri layer, not yet in a real Tauri window on each OS.

## Verification (each phase)
`pnpm lint` · `pnpm test` · `pnpm build` · `pnpm extensions:validate` ·
`cargo check` and `cargo test --lib` in `src-tauri/`.
