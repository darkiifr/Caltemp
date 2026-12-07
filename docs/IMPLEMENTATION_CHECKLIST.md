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
- [x] Recurring series: move, edit or delete a single occurrence (EXDATE +
  detached event linked by `recurrenceOf`). Dragging moves the occurrence,
  with a one-click "Toute la série"; the editor offers "Cette occurrence /
  Toute la série". EXDATE round-trips through ICS export and CalDAV.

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

## 11. Design-system migration
- [x] Every screen uses the semantic tokens (settings bodies, editor, day
  details, reminders list, marketplace, gallery, import wizard, ICS
  assistant, Dexter, map, pickers). The light-theme bridge for
  `text-white`/`bg-white/*` stays only as a safety net for extension themes.

## 12. Libraries
- [x] Radix primitives with shadcn-style local components
  (`src/components/ui/`), Motion (`framer-motion`) kept in lazy chunks, CSS
  and View Transitions for the rest.
- [x] GSAP not added: it is distributed under GreenSock's "standard
  no-charge" license, not MIT/OSI, which the brief excludes.
- [x] Animate UI / Motion Primitives not added: they are copy-in components
  on top of Motion; nothing they offer is missing from the current set.

## 13. Performance (measured on 5 000 events, 60 tasks)
| Work | Before | After |
|---|---|---|
| ICS parse, 0.75 MB feed (5 900 events) | 2 149 ms | 141 ms |
| Monthly analytics | 110 ms | 27 ms |
| Weekly review | 86 ms | 35 ms |
| Free windows, 14 days | 34 ms | 5 ms |
| Planning 60 tasks | 34 ms | 7 ms |
| Month view occurrence index | 8 ms | 6 ms |

- [x] Rust offload decision: the remaining domain work costs less than
  copying the events across IPC (≈ 15 ms for 5 000 events), so scheduling,
  analytics and ICS parsing stay in JS. Rust owns what needs the OS: atomic
  files, keychain, global shortcut, local model, Discord IPC.

## 14. Verified in a real desktop window (Linux, WebKitGTK)
- [x] Debug build run under Xvfb: shell, views, palette, analytics,
  persistence with `.bak` copies.
- [x] Quick capture end to end (global shortcut → floating window → event
  in the main window). Fixed: the shortcut handler blocked on Linux.
- [x] Fixed: Tauri JS packages out of step with the Rust crates (the CLI
  refused to build), month cells hiding titles at the default window size.
- [ ] Not run here: macOS and Windows windows (vibrancy/Mica, traffic
  lights, keychain backends). CI builds them; a manual pass is advised.

## Verification (each phase)
`pnpm lint` · `pnpm test` · `pnpm build` · `pnpm extensions:validate` ·
`cargo check` and `cargo test --lib` in `src-tauri/`.
