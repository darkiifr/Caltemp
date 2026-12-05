import React, { memo, useCallback, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Car, Check, Circle, Coffee, Footprints, Sparkles, Timer, Wand2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import TimeGrid from '../calendar/TimeGrid';
import { Button, Badge, EmptyState } from '../ui/primitives';
import { buildDailyBriefing, formatMinutes } from '../../domain/insights';
import { buildOccurrenceIndex, toDayKey } from '../../domain/events';
import { PRIORITIES } from '../../domain/tasks';

const time = (date) => new Date(date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function relative(date, now) {
  const minutes = Math.round((new Date(date) - now) / 60000);
  if (minutes <= 0) return 'maintenant';
  if (minutes < 60) return `dans ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `dans ${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
}

function BriefingTile({ icon: Icon, label, children, tone = 'neutral', onClick }) {
  const tones = {
    neutral: 'text-fg-subtle',
    ember: 'text-ember',
    danger: 'text-danger',
    warning: 'text-warning',
  };
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn('flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] bg-surface px-3 py-2.5 text-left shadow-ct-md', onClick && 'ct-press transition-colors hover:bg-surface-2')}
    >
      <span className={cn('flex items-center gap-1.5 text-[11px] font-medium', tones[tone])}>
        <Icon size={12} />
        {label}
      </span>
      <span className="min-w-0 truncate text-[13px] text-fg">{children}</span>
    </Tag>
  );
}

function TaskRow({ task, onToggle, onFocus, now }) {
  const priority = PRIORITIES.find(p => p.value === task.priority);
  const overdue = task.dueDate && new Date(task.dueDate) < now && !task.done;
  return (
    <div className="group flex items-center gap-2.5 rounded-[7px] px-2 py-1.5 hover:bg-hover">
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        aria-label={task.done ? `Rouvrir « ${task.title} »` : `Terminer « ${task.title} »`}
        onClick={() => onToggle(task)}
        className={cn('ct-press flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full transition-colors', task.done ? 'bg-success text-white' : 'shadow-[inset_0_0_0_1.5px_var(--ct-fg-faint)] hover:shadow-[inset_0_0_0_1.5px_var(--ct-fg-subtle)]')}
      >
        {task.done && <Check size={10} strokeWidth={3} />}
      </button>
      <span className={cn('min-w-0 flex-1 truncate text-[13px]', task.done ? 'text-fg-subtle line-through' : 'text-fg')}>{task.title}</span>
      {task.priority > 0 && !task.done && <Badge tone={task.priority === 3 ? 'danger' : task.priority === 2 ? 'warning' : 'neutral'}>{priority?.short}</Badge>}
      {overdue && <Badge tone="danger">En retard</Badge>}
      {task.scheduledEventId && !task.done && <CalendarClock size={12} className="shrink-0 text-fg-subtle" aria-label="Planifiée" />}
      {!task.done && (
        <button
          type="button"
          onClick={() => onFocus(task)}
          aria-label={`Se concentrer sur « ${task.title} »`}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-fg-subtle opacity-0 transition-opacity hover:bg-hover hover:text-ember group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Timer size={12} />
        </button>
      )}
    </div>
  );
}

function TodayView({
  events,
  tasks,
  now,
  settings,
  conflictKeys,
  selectedKey,
  dailyNote = '',
  onDailyNoteChange,
  onOpenEvent,
  onMoveEvent,
  onCreateEvent,
  onToggleTask,
  onPlanDay,
  onStartFocus,
  onOpenTasks,
  onOpenDexter,
}) {
  const briefing = useMemo(() => buildDailyBriefing({
    events,
    tasks,
    now,
    travel: settings.travel,
    workHours: settings.workHours,
  }), [events, tasks, now, settings.travel, settings.workHours]);

  const day = useMemo(() => [new Date(now.getFullYear(), now.getMonth(), now.getDate())],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toDayKey(now)]);
  const index = useMemo(() => buildOccurrenceIndex(events, day[0], day[0]), [events, day]);
  const getOccurrences = useCallback((date) => index.get(toDayKey(date)) || [], [index]);

  const todayTasks = useMemo(() => {
    const open = tasks.filter(task => !task.done);
    const relevant = [...briefing.overdueTasks, ...briefing.dueTodayTasks];
    const ids = new Set(relevant.map(task => task.id));
    const rest = open.filter(task => !ids.has(task.id) && task.priority >= 2).slice(0, 5);
    const doneToday = tasks.filter(task => task.done && task.doneAt && toDayKey(new Date(task.doneAt)) === toDayKey(now));
    return { focus: [...relevant, ...rest], doneToday };
  }, [briefing.overdueTasks, briefing.dueTodayTasks, now, tasks]);

  const [noteDraft, setNoteDraft] = useState(dailyNote);
  const [noteDay, setNoteDay] = useState(toDayKey(now));
  if (noteDay !== toDayKey(now)) {
    setNoteDay(toDayKey(now));
    setNoteDraft(dailyNote);
  }

  const departure = briefing.departures.find(item => item.leaveAt > new Date(now.getTime() - 15 * 60000));
  const unplanned = todayTasks.focus.filter(task => !task.scheduledEventId);

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col px-5 pb-4 pt-4">
        <header className="mb-3 shrink-0">
          <div className="ct-eyebrow">{now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.02em] text-fg">{briefing.greeting}</h1>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-fg-muted">{briefing.summary}</p>
        </header>

        <div className="mb-3 flex shrink-0 gap-2">
          {briefing.current ? (
            <BriefingTile icon={Circle} label="En cours" tone="ember" onClick={() => onOpenEvent(briefing.current)}>
              {briefing.current.title} · jusqu’à {time(new Date(new Date(briefing.current.date).getTime() + briefing.current.durationMinutes * 60000))}
            </BriefingTile>
          ) : briefing.next ? (
            <BriefingTile icon={CalendarClock} label={`Ensuite, ${relative(briefing.next.date, now)}`} onClick={() => onOpenEvent(briefing.next)}>
              {time(briefing.next.date)} · {briefing.next.title}
            </BriefingTile>
          ) : (
            <BriefingTile icon={Coffee} label="Agenda">Plus rien de prévu aujourd’hui</BriefingTile>
          )}
          {departure && (
            <BriefingTile icon={departure.travelMinutes > 25 ? Car : Footprints} label={`Départ ${relative(departure.leaveAt, now)}`} tone="warning" onClick={() => onOpenEvent(departure.event)}>
              {time(departure.leaveAt)} pour {departure.event.title} ({departure.travelMinutes} min)
            </BriefingTile>
          )}
          {briefing.conflicts.length > 0 && (
            <BriefingTile icon={AlertTriangle} label="Chevauchements" tone="danger" onClick={() => onOpenEvent(briefing.conflicts[0].b)}>
              {briefing.conflicts[0].a.title} / {briefing.conflicts[0].b.title}
            </BriefingTile>
          )}
          <BriefingTile icon={Timer} label="Meilleure plage de concentration" onClick={() => onStartFocus(null)}>
            {briefing.focusWindow ? `${briefing.focusWindow.label} · ${formatMinutes(briefing.focusWindow.minutes)}` : 'Aucune plage libre de 30 min'}
          </BriefingTile>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] bg-bg shadow-[inset_0_0_0_1px_var(--ct-line)]">
          <TimeGrid
            days={day}
            getOccurrences={getOccurrences}
            now={now}
            hourHeight={60}
            workHours={settings.workHours}
            conflictKeys={conflictKeys}
            selectedKey={selectedKey}
            onOpen={onOpenEvent}
            onMove={onMoveEvent}
            onCreate={onCreateEvent}
            className="pt-2"
          />
        </div>
      </div>

      <aside className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel" aria-label="Tâches et notes du jour">
        <div className="flex items-center justify-between px-4 pb-1 pt-4">
          <h2 className="text-[13px] font-semibold text-fg">Tâches du jour</h2>
          <button type="button" onClick={onOpenTasks} className="text-[12px] text-fg-subtle hover:text-fg">Toutes</button>
        </div>
        <div className="ct-scroll min-h-0 flex-1 overflow-y-auto px-2">
          {todayTasks.focus.length === 0 && todayTasks.doneToday.length === 0 ? (
            <EmptyState
              icon={<Check size={20} />}
              title="Rien d’urgent"
              description="Les tâches dues aujourd’hui, en retard ou prioritaires apparaissent ici."
            />
          ) : (
            <>
              {todayTasks.focus.map(task => (
                <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onFocus={onStartFocus} />
              ))}
              {todayTasks.doneToday.map(task => (
                <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onFocus={onStartFocus} />
              ))}
            </>
          )}
          {unplanned.length > 0 && (
            <div className="px-2 py-2">
              <Button size="sm" variant="secondary" className="w-full" onClick={() => onPlanDay(unplanned.map(task => task.id))}>
                <Wand2 size={13} className="shrink-0 text-ember" /> <span className="truncate">Planifier {unplanned.length > 1 ? `ces ${unplanned.length} tâches` : 'cette tâche'} aujourd’hui</span>
              </Button>
            </div>
          )}
        </div>

        <div className="border-t border-line px-4 pb-4 pt-3">
          <label htmlFor="ct-daily-note" className="mb-1.5 flex items-center justify-between text-[13px] font-semibold text-fg">
            Note du jour
            <span className="text-[11px] font-normal text-fg-faint">enregistrée localement</span>
          </label>
          <textarea
            id="ct-daily-note"
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            onBlur={() => noteDraft !== dailyNote && onDailyNoteChange(noteDraft)}
            placeholder="Intentions, notes de réunion, idées…"
            rows={6}
            className="ct-scroll w-full resize-none rounded-[8px] bg-surface px-2.5 py-2 text-[13px] leading-relaxed text-fg shadow-[inset_0_0_0_1px_var(--ct-line)] outline-none placeholder:text-fg-faint focus:shadow-[inset_0_0_0_1px_var(--ct-ember-line)]"
          />
          {onOpenDexter && (
            <button type="button" onClick={onOpenDexter} className="mt-2 flex items-center gap-1.5 text-[12px] text-fg-subtle hover:text-fg">
              <Sparkles size={12} /> Demander à Dexter d’organiser ma journée
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}

export default memo(TodayView);
