import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { layoutDayEvents } from '../../domain/smartScheduling';
import { cn } from '@/lib/utils';
import { transitionName } from '../../lib/motion';

/*
 * Continuous time grid used by the day, week and Today timeline views.
 *
 * Drag & drop is pointer-based (no HTML5 DnD: Tauri intercepts it on Windows
 * to deliver OS file drops). Gestures:
 *  - drag an event: move (15 min snapping, across days);
 *  - drag its bottom edge: resize;
 *  - drag on empty space: draw a new event; click: 1 h event;
 *  - Escape cancels; Alt+arrows move the focused event by 15 min / 1 day.
 */

const SNAP = 15;
const DRAG_THRESHOLD = 4;
const MINUTES = 24 * 60;

const pad = (n) => String(n).padStart(2, '0');
const fmt = (minutes) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
const minutesOf = (date) => date.getHours() * 60 + date.getMinutes();
const snap = (minutes) => Math.round(minutes / SNAP) * SNAP;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function atMinutes(day, minutes) {
  const date = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  date.setMinutes(minutes);
  return date;
}

function isReadOnly(event) {
  return Boolean(event.caldav?.readOnly) || String(event.externalId || '').includes('#');
}

const EventBlock = memo(function EventBlock({
  item, hourHeight, selected, conflict, dragging, onPointerDown, onOpen, onKeyMove, compact,
}) {
  const { event, startMin, endMin, column, columns, span } = item;
  const top = (startMin / 60) * hourHeight;
  const height = Math.max(18, ((endMin - startMin) / 60) * hourHeight - 2);
  const short = height < 40;
  const readOnly = isReadOnly(event);
  const time = `${fmt(startMin)} – ${fmt(endMin)}`;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${event.title}, ${time}${conflict ? ', en conflit' : ''}`}
      data-event-id={event.id}
      data-start={new Date(event.date).getTime()}
      data-selected={selected || undefined}
      data-conflict={conflict || undefined}
      data-dragging={dragging || undefined}
      data-tentative={String(event.status || '').toUpperCase() === 'TENTATIVE' || undefined}
      onPointerDown={(e) => onPointerDown(e, item, 'move')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(event, e.currentTarget);
        } else if (e.altKey && !readOnly && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          onKeyMove(item, e.key);
        }
      }}
      className={cn('ct-event group absolute cursor-default overflow-hidden px-2 text-left outline-none', short ? 'py-0.5' : 'py-1.5')}
      style={{
        '--ev': event.color || '#8b8b93',
        top,
        height,
        left: `calc(${(column / columns) * 100}% + 1px)`,
        width: `calc(${(span / columns) * 100}% - ${compact ? 3 : 4}px)`,
        viewTransitionName: selected ? transitionName('event', event.occurrenceKey || event.id) : undefined,
      }}
    >
      <div className={cn('flex min-w-0', short ? 'items-center gap-1.5' : 'flex-col gap-0.5')}>
        <span className="truncate text-[12px] font-medium leading-tight">{event.title}</span>
        <span className="ct-num shrink-0 truncate text-[10.5px] leading-tight text-fg-subtle">
          {short ? fmt(startMin) : time}
          {!short && event.location ? ` · ${event.location}` : ''}
        </span>
      </div>
      {!readOnly && (
        <span
          aria-hidden="true"
          onPointerDown={(e) => {
            e.stopPropagation();
            onPointerDown(e, item, 'resize');
          }}
          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize opacity-0 transition-opacity group-hover:opacity-100"
          style={{ background: 'linear-gradient(transparent, color-mix(in oklab, var(--ev) 35%, transparent))' }}
        />
      )}
    </div>
  );
});

function TimeGrid({
  days,
  getOccurrences,
  now = new Date(),
  hourHeight = 48,
  workHours,
  conflictKeys,
  selectedKey,
  onOpen,
  onMove,
  onCreate,
  compact = false,
  showDayHeaders = true,
  scrollToHour,
  className,
  renderDayHeader,
}) {
  const scrollRef = useRef(null);
  const columnsRef = useRef(null);
  const sessionRef = useRef(null);
  const [preview, setPreview] = useState(null);

  const columns = useMemo(() => days.map(day => {
    const occurrences = getOccurrences(day);
    const timed = occurrences.filter(event => !event.allDay);
    return {
      day,
      allDay: occurrences.filter(event => event.allDay),
      layout: layoutDayEvents(timed, { minDurationMinutes: 20 }),
    };
  }), [days, getOccurrences]);

  const hasAllDay = columns.some(column => column.allDay.length);
  const nowMinutes = minutesOf(now);

  // Initial scroll: a little before the current time (or work start).
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const startHour = scrollToHour ?? (days.some(day => sameDay(day, now)) ? Math.max(0, now.getHours() - 2) : 7);
    node.scrollTop = startHour * hourHeight;
    // Only when the visible range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.length, days[0]?.getTime(), hourHeight]);

  const pointToSlot = useCallback((clientX, clientY) => {
    const rect = columnsRef.current.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width - 1);
    const dayIndex = clamp(Math.floor((x / rect.width) * days.length), 0, days.length - 1);
    const y = clientY - rect.top;
    const minutes = clamp((y / hourHeight) * 60, 0, MINUTES);
    return { dayIndex, minutes };
  }, [days.length, hourHeight]);

  const endSession = useCallback((commit) => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (!session) return;
    setPreview(null);
    if (!commit) return;
    if (!session.moved) {
      if (session.kind === 'create') {
        const start = snap(session.origin.minutes - 30);
        onCreate?.(atMinutes(days[session.origin.dayIndex], clamp(start, 0, MINUTES - 60)), 60);
      } else if (session.kind === 'move') {
        onOpen?.(session.item.event, session.element);
      }
      return;
    }
    const p = session.preview;
    if (!p) return;
    if (session.kind === 'create') {
      onCreate?.(atMinutes(days[p.dayIndex], p.startMin), p.endMin - p.startMin);
    } else {
      const unchanged = p.dayIndex === session.origin.dayIndexOfItem
        && p.startMin === session.item.startMin
        && p.endMin === session.item.endMin;
      if (!unchanged) onMove?.(session.item.event, atMinutes(days[p.dayIndex], p.startMin), p.endMin - p.startMin);
    }
  }, [days, onCreate, onMove, onOpen]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && sessionRef.current) {
        e.stopPropagation();
        endSession(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [endSession]);

  const startSession = useCallback((e, item, kind) => {
    if (e.button !== 0) return;
    const event = item?.event;
    if (kind !== 'create' && event && isReadOnly(event) && kind === 'resize') return;
    e.stopPropagation();
    const origin = pointToSlot(e.clientX, e.clientY);
    const dayIndexOfItem = item ? columns.findIndex(column => column.layout.includes(item)) : origin.dayIndex;
    sessionRef.current = {
      kind,
      item,
      element: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      origin: { ...origin, dayIndexOfItem },
      moved: false,
      readOnly: event ? isReadOnly(event) : false,
      preview: null,
    };
    scrollRef.current?.setPointerCapture?.(e.pointerId);
  }, [columns, pointToSlot]);

  const onPointerMove = useCallback((e) => {
    const session = sessionRef.current;
    if (!session) return;
    if (!session.moved) {
      if (Math.hypot(e.clientX - session.startX, e.clientY - session.startY) < DRAG_THRESHOLD) return;
      if (session.readOnly) return;
      session.moved = true;
    }
    const point = pointToSlot(e.clientX, e.clientY);
    let next;
    if (session.kind === 'create') {
      const a = snap(session.origin.minutes);
      const b = snap(point.minutes);
      const startMin = clamp(Math.min(a, b), 0, MINUTES - SNAP);
      const endMin = clamp(Math.max(a, b, startMin + SNAP), SNAP, MINUTES);
      next = { dayIndex: session.origin.dayIndex, startMin, endMin, title: 'Nouvel événement', color: 'var(--ct-ember)' };
    } else if (session.kind === 'resize') {
      const endMin = clamp(snap(point.minutes), session.item.startMin + SNAP, MINUTES);
      next = { dayIndex: session.origin.dayIndexOfItem, startMin: session.item.startMin, endMin };
    } else {
      const duration = session.item.endMin - session.item.startMin;
      const delta = snap(point.minutes - session.origin.minutes);
      const startMin = clamp(session.item.startMin + delta, 0, MINUTES - duration);
      const dayIndex = clamp(session.origin.dayIndexOfItem + (point.dayIndex - session.origin.dayIndex), 0, days.length - 1);
      next = { dayIndex, startMin, endMin: startMin + duration };
    }
    session.preview = next;
    setPreview({ ...next, kind: session.kind, item: session.item });

    // Auto-scroll near the edges.
    const node = scrollRef.current;
    const rect = node.getBoundingClientRect();
    if (e.clientY < rect.top + 28) node.scrollTop -= 12;
    else if (e.clientY > rect.bottom - 28) node.scrollTop += 12;
  }, [days.length, pointToSlot]);

  const onKeyMove = useCallback((item, key) => {
    const columnIndex = columns.findIndex(column => column.layout.includes(item));
    const duration = item.endMin - item.startMin;
    let dayIndex = columnIndex;
    let startMin = item.startMin;
    if (key === 'ArrowUp') startMin = clamp(startMin - SNAP, 0, MINUTES - duration);
    if (key === 'ArrowDown') startMin = clamp(startMin + SNAP, 0, MINUTES - duration);
    const base = days[dayIndex];
    let target = atMinutes(base, startMin);
    if (key === 'ArrowLeft') target = new Date(target.getTime() - 86400000);
    if (key === 'ArrowRight') target = new Date(target.getTime() + 86400000);
    // Keep keyboard focus on the moved block: it re-mounts at its new time, and a
    // moved occurrence of a series even becomes a new event.
    Promise.resolve(onMove?.(item.event, target, duration)).then((movedId) => {
      requestAnimationFrame(() => {
        const id = typeof movedId === 'string' ? movedId : item.event.id;
        const blocks = [...(scrollRef.current?.querySelectorAll('[data-event-id]') || [])].filter(node => node.dataset.eventId === id);
        (blocks.find(node => Number(node.dataset.start) === target.getTime()) || blocks[0])?.focus();
      });
    }).catch(() => {});
  }, [columns, days, onMove]);

  const [workStart, workEnd] = useMemo(() => {
    if (!workHours) return [null, null];
    const [sh, sm] = workHours.start.split(':').map(Number);
    const [eh, em] = workHours.end.split(':').map(Number);
    return [sh * 60 + sm, eh * 60 + em];
  }, [workHours]);

  const gutter = compact ? 44 : 52;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      {showDayHeaders && days.length > 1 && (
        <div className="flex shrink-0 ct-hairline" style={{ paddingLeft: gutter }}>
          {days.map((day) => {
            const isToday = sameDay(day, now);
            return (
              <div key={day.getTime()} className="flex-1 px-2 pb-2 pt-1">
                {renderDayHeader ? renderDayHeader(day, isToday) : (
                  <div className="flex items-baseline gap-1.5">
                    <span className={cn('text-[11px] font-medium uppercase tracking-wider', isToday ? 'text-ember' : 'text-fg-subtle')}>
                      {day.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')}
                    </span>
                    <span className={cn('ct-num text-[17px] font-semibold tracking-tight', isToday ? 'text-ember' : 'text-fg')}>
                      {day.getDate()}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasAllDay && (
        <div className="flex shrink-0 ct-hairline py-1" style={{ paddingLeft: gutter }}>
          <span className="sr-only">Journée entière</span>
          {columns.map(({ day, allDay }) => (
            <div key={day.getTime()} className="flex min-w-0 flex-1 flex-col gap-0.5 px-0.5">
              {allDay.slice(0, 3).map(event => (
                <button
                  key={event.occurrenceKey || event.id}
                  type="button"
                  onClick={(e) => onOpen?.(event, e.currentTarget)}
                  className="ct-event truncate px-1.5 py-0.5 text-left text-[11.5px] font-medium"
                  style={{ '--ev': event.color || '#8b8b93' }}
                >
                  {event.title}
                </button>
              ))}
              {allDay.length > 3 && <span className="px-1.5 text-[10.5px] text-fg-subtle">+{allDay.length - 3}</span>}
            </div>
          ))}
        </div>
      )}

      <div
        ref={scrollRef}
        className="ct-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        onPointerMove={onPointerMove}
        onPointerUp={() => endSession(true)}
        onPointerCancel={() => endSession(false)}
      >
        <div className="relative" style={{ height: 24 * hourHeight }}>
          {/* Hour rules */}
          {Array.from({ length: 24 }, (_, hour) => (
            <div key={hour} className="pointer-events-none absolute inset-x-0" style={{ top: hour * hourHeight }}>
              {hour > 0 && (
                <span className="ct-num absolute -translate-y-1/2 pr-2 text-right text-[10.5px] text-fg-faint" style={{ width: gutter }}>
                  {pad(hour)}:00
                </span>
              )}
              <div className="absolute right-0 border-t border-line" style={{ left: gutter }} />
            </div>
          ))}

          <div ref={columnsRef} className="absolute inset-y-0 right-0 flex" style={{ left: gutter }}>
            {columns.map(({ day, layout }, dayIndex) => {
              const isToday = sameDay(day, now);
              return (
                <div
                  key={day.getTime()}
                  className={cn('relative flex-1', dayIndex > 0 && 'border-l border-line')}
                  onPointerDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (onCreate) startSession(e, null, 'create');
                  }}
                  onDoubleClick={(e) => e.preventDefault()}
                >
                  {workStart !== null && (
                    <>
                      <div className="pointer-events-none absolute inset-x-0 top-0 bg-[color-mix(in_oklab,var(--ct-canvas)_45%,transparent)]" style={{ height: (workStart / 60) * hourHeight }} />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-[color-mix(in_oklab,var(--ct-canvas)_45%,transparent)]" style={{ top: (workEnd / 60) * hourHeight }} />
                    </>
                  )}
                  {layout.map(item => (
                    <EventBlock
                      key={item.event.occurrenceKey || item.event.id}
                      item={item}
                      hourHeight={hourHeight}
                      compact={compact}
                      selected={selectedKey && (item.event.occurrenceKey === selectedKey || item.event.id === selectedKey)}
                      conflict={conflictKeys?.has(item.event.occurrenceKey)}
                      dragging={preview?.item === item && preview.kind !== 'create'}
                      onPointerDown={startSession}
                      onOpen={onOpen}
                      onKeyMove={onKeyMove}
                    />
                  ))}
                  {preview && preview.dayIndex === dayIndex && (
                    <div
                      className="ct-event ct-event-ghost absolute px-2 py-1"
                      style={{
                        '--ev': preview.item?.event.color || preview.color || 'var(--ct-ember)',
                        top: (preview.startMin / 60) * hourHeight,
                        height: Math.max(18, ((preview.endMin - preview.startMin) / 60) * hourHeight - 2),
                        left: 1,
                        right: 4,
                      }}
                    >
                      <div className="truncate text-[12px] font-medium">{preview.item?.event.title || preview.title}</div>
                      <div className="ct-num text-[10.5px] text-fg-muted">{fmt(preview.startMin)} – {fmt(preview.endMin)}</div>
                    </div>
                  )}
                  {isToday && (
                    <div className="pointer-events-none absolute inset-x-0 z-40" style={{ top: (nowMinutes / 60) * hourHeight }}>
                      <div className="ct-now-line" />
                      <div className="ct-now-dot absolute -left-[5px] -top-[4px]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {days.some(day => sameDay(day, now)) && (
            <span
              className="ct-num pointer-events-none absolute z-40 -translate-y-1/2 rounded-[4px] bg-ember px-1 text-[10px] font-semibold text-ember-fg"
              style={{ top: (nowMinutes / 60) * hourHeight, left: 4 }}
            >
              {fmt(nowMinutes)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(TimeGrid);
