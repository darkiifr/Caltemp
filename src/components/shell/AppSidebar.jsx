import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  BarChart3, CalendarArrowDown, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, ListTodo,
  PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sparkles, Sun, Timer,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Kbd } from '../ui/primitives';
import { buildOccurrenceIndex, toDayKey } from '../../domain/events';
import { focusStateAt, formatCountdown } from '../../domain/focus';

// Ticks once a second, but only itself and only while the window is visible.
function FocusCountdown({ session }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) setNow(new Date()); }, 1000);
    return () => clearInterval(id);
  }, []);
  const state = focusStateAt(session, now);
  return (
    <>
      <span>{state.done ? 'Terminé' : state.phase === 'work' ? 'Concentration' : 'Pause'}</span>
      <span className="ct-num text-[12px]">{state.paused ? 'en pause' : formatCountdown(state.remainingMs)}</span>
    </>
  );
}

const NAV = [
  { id: 'today', label: 'Aujourd’hui', icon: Sun, shortcut: '1' },
  { id: 'calendar', label: 'Calendrier', icon: CalendarDays, shortcut: '2' },
  { id: 'tasks', label: 'Tâches', icon: CircleCheck, shortcut: '3' },
  { id: 'insights', label: 'Analyses', icon: BarChart3, shortcut: '4' },
  { id: 'dexter', label: 'Dexter', icon: Sparkles, shortcut: '5' },
];

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

const MiniMonth = memo(function MiniMonth({ events, onPickDate, selectedDate }) {
  const [cursor, setCursor] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const today = new Date();
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  const index = useMemo(
    () => buildOccurrenceIndex(events, gridStart, new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 41)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, gridStart.getTime()],
  );
  const selectedKey = selectedDate ? toDayKey(selectedDate) : null;

  return (
    <div className="px-2">
      <div className="mb-1 flex items-center justify-between pl-1.5">
        <span className="text-[12px] font-semibold text-fg">
          {MONTHS[cursor.getMonth()]} <span className="font-normal text-fg-subtle">{cursor.getFullYear()}</span>
        </span>
        <div className="flex">
          <button type="button" aria-label="Mois précédent" className="flex h-5 w-5 items-center justify-center rounded-[5px] text-fg-subtle hover:bg-hover hover:text-fg" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
            <ChevronLeft size={12} />
          </button>
          <button type="button" aria-label="Mois suivant" className="flex h-5 w-5 items-center justify-center rounded-[5px] text-fg-subtle hover:bg-hover hover:text-fg" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
            <ChevronRight size={12} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 text-center">
        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => (
          <span key={i} className="pb-0.5 text-[9.5px] font-medium text-fg-faint">{d}</span>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
          const key = toDayKey(date);
          const inMonth = date.getMonth() === cursor.getMonth();
          const isToday = key === toDayKey(today);
          const busy = index.has(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => onPickDate(date)}
              aria-label={date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
              className={cn(
                'ct-num relative mx-auto flex h-[22px] w-[22px] items-center justify-center rounded-full text-[10.5px] transition-colors',
                isToday ? 'bg-ember font-semibold text-ember-fg' : key === selectedKey ? 'bg-pressed text-fg' : inMonth ? 'text-fg-muted hover:bg-hover' : 'text-fg-faint hover:bg-hover',
              )}
            >
              {date.getDate()}
              {busy && !isToday && <span className="absolute bottom-[2px] h-[3px] w-[3px] rounded-full bg-fg-subtle" />}
            </button>
          );
        })}
      </div>
    </div>
  );
});

function AppSidebar({
  section,
  onNavigate,
  collapsed,
  onToggleCollapsed,
  onQuickCreate,
  onSearch,
  onOpenImport,
  onOpenReminders,
  onOpenSettings,
  onStartFocus,
  focusSession,
  openTaskCount = 0,
  events,
  onPickDate,
  selectedDate,
  profiles = [],
  activeProfile = 'all',
  onProfileChange,
}) {
  const item = (entry) => {
    const Icon = entry.icon;
    const active = section === entry.id;
    return (
      <button
        key={entry.id}
        type="button"
        onClick={() => onNavigate(entry.id)}
        aria-current={active ? 'page' : undefined}
        title={collapsed ? `${entry.label} (Ctrl+${entry.shortcut})` : undefined}
        className={cn(
          'ct-row group flex h-8 w-full items-center gap-2.5 px-2 text-[13px] font-medium',
          active ? 'text-fg' : 'text-fg-muted hover:text-fg',
          collapsed && 'justify-center px-0',
        )}
      >
        <Icon size={16} strokeWidth={1.9} className={cn('shrink-0', active ? 'text-fg' : 'text-fg-subtle group-hover:text-fg-muted')} />
        {!collapsed && <span className="flex-1 truncate text-left">{entry.label}</span>}
        {!collapsed && entry.id === 'tasks' && openTaskCount > 0 && (
          <span className="ct-num text-[11px] text-fg-subtle">{openTaskCount}</span>
        )}
      </button>
    );
  };

  return (
    <nav
      aria-label="Navigation principale"
      className={cn(
        'flex shrink-0 flex-col border-r border-line bg-panel transition-[width] duration-200 ease-ct-out',
        collapsed ? 'w-[56px]' : 'w-[var(--ct-sidebar-w)]',
      )}
    >
      <div className={cn('flex flex-col gap-1 px-2 pt-2', collapsed && 'items-center')}>
        <button
          type="button"
          onClick={onQuickCreate}
          title="Nouvel événement ou tâche (N)"
          className={cn(
            'ct-press flex h-8 w-full items-center gap-2 rounded-[8px] bg-surface-2 px-2 text-[13px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--ct-line)] hover:bg-surface-3',
            collapsed && 'w-8 justify-center px-0',
          )}
        >
          <Plus size={15} className="text-ember" />
          {!collapsed && <span className="flex-1 text-left">Nouveau</span>}
          {!collapsed && <Kbd>N</Kbd>}
        </button>
        <button
          type="button"
          onClick={onSearch}
          title="Rechercher et commandes (Ctrl+K)"
          className={cn('ct-row flex h-8 w-full items-center gap-2.5 px-2 text-[13px] text-fg-subtle hover:text-fg', collapsed && 'w-8 justify-center px-0')}
        >
          <Search size={15} />
          {!collapsed && <span className="flex-1 text-left">Rechercher</span>}
          {!collapsed && <Kbd>Mod+K</Kbd>}
        </button>
      </div>

      <div className={cn('mt-3 flex flex-col gap-0.5 px-2', collapsed && 'items-center')}>
        {NAV.map(item)}
      </div>

      <div className={cn('mt-3 px-2', collapsed && 'flex justify-center')}>
        <button
          type="button"
          onClick={onStartFocus}
          title="Session de concentration (F)"
          className={cn(
            'ct-row flex h-8 w-full items-center gap-2.5 px-2 text-[13px] font-medium',
            focusSession ? 'text-ember' : 'text-fg-muted hover:text-fg',
            collapsed && 'w-8 justify-center px-0',
          )}
        >
          <Timer size={16} strokeWidth={1.9} className={focusSession ? 'text-ember' : 'text-fg-subtle'} />
          {!collapsed && (
            <span className="flex flex-1 items-center justify-between">
              {focusSession ? <FocusCountdown session={focusSession} /> : <span>Focus</span>}
            </span>
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="mt-4">
          <MiniMonth events={events} onPickDate={onPickDate} selectedDate={selectedDate} />
        </div>
      )}

      {!collapsed && profiles.length > 0 && (
        <div className="mt-4 px-2">
          <div className="ct-eyebrow mb-1 px-2">Profils</div>
          {[{ id: 'all', label: 'Tout afficher', color: null }, ...profiles].map(profile => (
            <button
              key={profile.id}
              type="button"
              onClick={() => onProfileChange(profile.id)}
              data-active={activeProfile === profile.id || undefined}
              className={cn('ct-row flex h-7 w-full items-center gap-2.5 px-2 text-[12.5px]', activeProfile === profile.id ? 'text-fg' : 'text-fg-muted hover:text-fg')}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                style={profile.color ? { background: profile.color } : { boxShadow: 'inset 0 0 0 1.5px var(--ct-fg-subtle)' }}
              />
              <span className="flex-1 truncate text-left">{profile.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex-1" />

      <div className={cn('flex flex-col gap-0.5 border-t border-line px-2 py-2', collapsed && 'items-center')}>
        {[
          { label: 'Importer un agenda', icon: CalendarArrowDown, onClick: onOpenImport },
          { label: 'Tous les événements', icon: ListTodo, onClick: onOpenReminders },
          { label: 'Paramètres', icon: Settings, onClick: onOpenSettings },
        ].map(({ label, icon: Icon, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            title={collapsed ? label : undefined}
            className={cn('ct-row flex h-7 w-full items-center gap-2.5 px-2 text-[12.5px] text-fg-muted hover:text-fg', collapsed && 'w-8 justify-center px-0')}
          >
            <Icon size={15} className="shrink-0 text-fg-subtle" />
            {!collapsed && <span className="truncate">{label}</span>}
          </button>
        ))}
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? 'Déplier la barre latérale' : 'Replier la barre latérale'}
          title="Replier / déplier (Ctrl+B)"
          className={cn('ct-row flex h-7 w-full items-center gap-2.5 px-2 text-[12.5px] text-fg-subtle hover:text-fg', collapsed && 'w-8 justify-center px-0')}
        >
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          {!collapsed && <span>Replier</span>}
        </button>
      </div>
    </nav>
  );
}

export default memo(AppSidebar);
