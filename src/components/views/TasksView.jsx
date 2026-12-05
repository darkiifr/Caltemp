import React, { memo, useMemo, useRef, useState } from 'react';
import { CalendarClock, CalendarX2, Check, ChevronDown, CircleCheck, Flag, Hourglass, Timer, Trash2, Wand2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge, Button, EmptyState, IconButton, Kbd, SectionHeader } from '../ui/primitives';
import { groupTasks, planTaskBlocks, PRIORITIES } from '../../domain/tasks';
import { describeNaturalInput, parseNaturalInput } from '../../domain/naturalLanguage';

const GROUPS = [
  ['overdue', 'En retard'],
  ['today', 'Aujourd’hui'],
  ['upcoming', 'À venir'],
  ['someday', 'Sans échéance'],
  ['done', 'Terminées'],
];

const ESTIMATES = [15, 30, 45, 60, 90, 120, 180];

function dueLabel(task, now) {
  if (!task.dueDate) return null;
  const due = new Date(task.dueDate);
  const days = Math.round((new Date(due.getFullYear(), due.getMonth(), due.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (days === 0) return 'Aujourd’hui';
  if (days === 1) return 'Demain';
  if (days === -1) return 'Hier';
  if (days < 0) return `Il y a ${-days} j`;
  if (days < 7) return due.toLocaleDateString('fr-FR', { weekday: 'long' });
  return due.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

function toDateInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TaskItem = memo(function TaskItem({ task, now, expanded, onExpand, onToggle, onUpdate, onDelete, onFocus, onUnschedule, onOpenBlock }) {
  const overdue = !task.done && task.dueDate && new Date(task.dueDate) < now;
  const [title, setTitle] = useState(task.title);
  const [syncedTitle, setSyncedTitle] = useState(task.title);
  if (syncedTitle !== task.title) {
    setSyncedTitle(task.title);
    setTitle(task.title);
  }

  return (
    <li className={cn('group rounded-[8px] transition-colors', expanded ? 'bg-surface shadow-ct-md' : 'hover:bg-hover')}>
      <div className="flex items-center gap-2.5 px-2.5 py-[7px]">
        <button
          type="button"
          role="checkbox"
          aria-checked={task.done}
          aria-label={task.done ? `Rouvrir « ${task.title} »` : `Terminer « ${task.title} »`}
          onClick={() => onToggle(task)}
          className={cn(
            'ct-press flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full transition-colors',
            task.done ? 'bg-success text-white' : task.priority === 3 ? 'shadow-[inset_0_0_0_1.5px_var(--ct-danger)]' : task.priority === 2 ? 'shadow-[inset_0_0_0_1.5px_var(--ct-warning)]' : 'shadow-[inset_0_0_0_1.5px_var(--ct-fg-faint)]',
          )}
        >
          {task.done && <Check size={11} strokeWidth={3} />}
        </button>
        <button type="button" onClick={() => onExpand(expanded ? null : task.id)} className="min-w-0 flex-1 text-left">
          <span className={cn('block truncate text-[13.5px]', task.done ? 'text-fg-subtle line-through' : 'text-fg')}>{task.title}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {task.scheduledEventId && !task.done && (
            <button type="button" onClick={() => onOpenBlock(task)} className="flex items-center gap-1 text-[11.5px] text-info hover:underline">
              <CalendarClock size={12} /> Planifiée
            </button>
          )}
          {task.estimateMinutes && !task.done && <span className="ct-num text-[11.5px] text-fg-subtle">{task.estimateMinutes} min</span>}
          {task.dueDate && <Badge tone={overdue ? 'danger' : 'neutral'}>{dueLabel(task, now)}</Badge>}
          {!task.done && (
            <IconButton size="sm" label="Se concentrer" onClick={() => onFocus(task)} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
              <Timer size={13} />
            </IconButton>
          )}
        </div>
      </div>

      {expanded && (
        <div className="ct-fade grid gap-3 border-t border-line px-3 pb-3 pt-2.5">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => title.trim() && title !== task.title && onUpdate({ ...task, title: title.trim() })}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            aria-label="Titre de la tâche"
            className="h-8 rounded-[7px] bg-surface-2 px-2.5 text-[13.5px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--ct-line)] focus:shadow-[inset_0_0_0_1px_var(--ct-ember-line)]"
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[12px] text-fg-subtle"><Flag size={12} /> Priorité</span>
            {PRIORITIES.map(priority => (
              <button
                key={priority.value}
                type="button"
                onClick={() => onUpdate({ ...task, priority: priority.value })}
                aria-pressed={task.priority === priority.value}
                className={cn('h-6 rounded-[6px] px-2 text-[12px]', task.priority === priority.value ? 'bg-pressed text-fg' : 'text-fg-subtle hover:bg-hover')}
              >
                {priority.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[12px] text-fg-subtle"><Hourglass size={12} /> Durée</span>
            {ESTIMATES.map(minutes => (
              <button
                key={minutes}
                type="button"
                onClick={() => onUpdate({ ...task, estimateMinutes: minutes })}
                aria-pressed={task.estimateMinutes === minutes}
                className={cn('ct-num h-6 rounded-[6px] px-2 text-[12px]', task.estimateMinutes === minutes ? 'bg-pressed text-fg' : 'text-fg-subtle hover:bg-hover')}
              >
                {minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[12px] text-fg-subtle">
              Échéance
              <input
                type="text"
                inputMode="numeric"
                placeholder="AAAA-MM-JJ"
                defaultValue={toDateInput(task.dueDate)}
                key={task.dueDate || 'none'}
                onBlur={(event) => {
                  const value = event.target.value.trim();
                  if (!value) return task.dueDate && onUpdate({ ...task, dueDate: null });
                  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                  if (!match) return undefined;
                  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59);
                  return onUpdate({ ...task, dueDate: date.toISOString() });
                }}
                className="ct-num h-6 w-[110px] rounded-[6px] bg-surface-2 px-2 text-[12px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--ct-line)]"
              />
            </label>
            <div className="flex-1" />
            {task.scheduledEventId && (
              <Button size="xs" variant="ghost" onClick={() => onUnschedule(task)}><CalendarX2 size={12} /> Retirer du calendrier</Button>
            )}
            <Button size="xs" variant="danger" onClick={() => onDelete(task)}><Trash2 size={12} /> Supprimer</Button>
          </div>
          <textarea
            defaultValue={task.notes}
            key={`notes-${task.id}`}
            onBlur={(event) => event.target.value !== task.notes && onUpdate({ ...task, notes: event.target.value })}
            placeholder="Notes"
            rows={2}
            className="resize-none rounded-[7px] bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--ct-line)] placeholder:text-fg-faint"
          />
        </div>
      )}
    </li>
  );
});

function TasksView({ tasks, events, now, settings, categories = [], onAddTask, onUpdateTask, onDeleteTask, onToggleTask, onApplyPlan, onUnschedule, onStartFocus, onOpenBlock }) {
  const [draft, setDraft] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [plan, setPlan] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const inputRef = useRef(null);
  const groups = useMemo(() => groupTasks(tasks, now), [tasks, now]);
  const parsed = useMemo(() => parseNaturalInput(draft, { categories, now }), [draft, categories, now]);
  const openCount = tasks.filter(task => !task.done).length;

  const submit = () => {
    if (!draft.trim()) return;
    onAddTask({ ...parsed, kind: 'task', title: parsed.title || draft.trim() });
    setDraft('');
  };

  const buildPlan = () => {
    const [sh, sm] = settings.workHours.start.split(':').map(Number);
    const [eh, em] = settings.workHours.end.split(':').map(Number);
    setPlan(planTaskBlocks(tasks, events, {
      now,
      dayStartMinutes: sh * 60 + sm,
      dayEndMinutes: eh * 60 + em,
      workingDays: settings.workHours.days,
    }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-6 pb-3 pt-5">
        <SectionHeader
          eyebrow="Tâches"
          title={openCount ? `${openCount} à faire` : 'Tout est fait'}
          description="Priorités, échéances et durées estimées : Caltemp place les tâches dans vos créneaux libres."
          actions={(
            <Button variant="primary" size="sm" onClick={buildPlan} disabled={!openCount}>
              <Wand2 size={13} /> Planifier automatiquement
            </Button>
          )}
        />
        <div className="mt-4 flex items-center gap-2 rounded-[10px] bg-surface px-3 shadow-ct-md">
          <CircleCheck size={15} className="shrink-0 text-fg-subtle" />
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && submit()}
            placeholder="Ajouter une tâche : « Rendre le rapport avant vendredi !! (2h) »"
            aria-label="Nouvelle tâche"
            className="h-10 min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-faint"
          />
          {draft.trim() && <span className="truncate text-[12px] text-fg-subtle">{describeNaturalInput({ ...parsed, kind: 'task' })}</span>}
          <Kbd>Enter</Kbd>
        </div>
      </div>

      {plan && (
        <div className="ct-rise mx-6 mb-3 rounded-[10px] bg-surface p-3 shadow-ct-md" role="region" aria-label="Proposition de planification">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-semibold text-fg">
              {plan.proposals.length ? `${plan.proposals.length} créneau${plan.proposals.length > 1 ? 'x' : ''} proposé${plan.proposals.length > 1 ? 's' : ''}` : 'Aucun créneau disponible'}
            </div>
            <IconButton label="Fermer la proposition" size="sm" onClick={() => setPlan(null)}><X size={13} /></IconButton>
          </div>
          <ul className="grid gap-1">
            {plan.proposals.map(proposal => (
              <li key={proposal.taskId} className="flex items-center gap-3 rounded-[7px] px-2 py-1.5 text-[13px] hover:bg-hover">
                <span className="ct-num w-[150px] shrink-0 text-fg-muted">
                  {proposal.start.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })} · {proposal.start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="min-w-0 flex-1 truncate text-fg">{proposal.task.title}</span>
                <span className="ct-num text-[12px] text-fg-subtle">{proposal.durationMinutes} min</span>
              </li>
            ))}
            {plan.unscheduled.map(({ task, reason }) => (
              <li key={task.id} className="flex items-center gap-3 rounded-[7px] px-2 py-1.5 text-[13px]">
                <span className="w-[150px] shrink-0 text-danger">Non planifiée</span>
                <span className="min-w-0 flex-1 truncate text-fg-muted">{task.title}</span>
                <span className="text-[12px] text-fg-subtle">{reason}</span>
              </li>
            ))}
          </ul>
          {plan.proposals.length > 0 && (
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPlan(null)}>Annuler</Button>
              <Button size="sm" variant="primary" onClick={() => { onApplyPlan(plan.proposals); setPlan(null); }}>
                <Check size={13} /> Ajouter au calendrier
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="ct-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {openCount === 0 && !groups.done.length && (
          <EmptyState
            icon={<CircleCheck size={22} />}
            title="Aucune tâche"
            description="Tapez une tâche ci-dessus. « !! » pour la priorité, « avant vendredi » pour l’échéance, « (45 min) » pour la durée."
          />
        )}
        {GROUPS.map(([key, label]) => {
          const list = groups[key];
          if (!list.length) return null;
          if (key === 'done') {
            return (
              <section key={key} className="mt-4">
                <button type="button" onClick={() => setShowDone(!showDone)} className="ct-eyebrow flex items-center gap-1 px-2.5 py-1 hover:text-fg-muted" aria-expanded={showDone}>
                  <ChevronDown size={12} className={cn('transition-transform', !showDone && '-rotate-90')} />
                  {label} · {list.length}
                </button>
                {showDone && (
                  <ul className="mt-1 grid gap-0.5">
                    {list.slice(0, 50).map(task => (
                      <TaskItem key={task.id} task={task} now={now} expanded={expandedId === task.id} onExpand={setExpandedId} onToggle={onToggleTask} onUpdate={onUpdateTask} onDelete={onDeleteTask} onFocus={onStartFocus} onUnschedule={onUnschedule} onOpenBlock={onOpenBlock} />
                    ))}
                  </ul>
                )}
              </section>
            );
          }
          return (
            <section key={key} className="mt-4 first:mt-1">
              <h3 className={cn('ct-eyebrow px-2.5 py-1', key === 'overdue' && 'text-danger')}>{label} · {list.length}</h3>
              <ul className="mt-1 grid gap-0.5">
                {list.map(task => (
                  <TaskItem key={task.id} task={task} now={now} expanded={expandedId === task.id} onExpand={setExpandedId} onToggle={onToggleTask} onUpdate={onUpdateTask} onDelete={onDeleteTask} onFocus={onStartFocus} onUnschedule={onUnschedule} onOpenBlock={onOpenBlock} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default memo(TasksView);
