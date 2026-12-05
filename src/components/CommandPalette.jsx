import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, BellOff, CalendarClock, CalendarPlus, CircleCheck, Command, Download, MapPin, Repeat, Search, Timer,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Kbd } from './ui/primitives';
import { describeNaturalInput, parseNaturalInput } from '../domain/naturalLanguage';
import { getNextOccurrence } from '../domain/events';

/*
 * Global command palette (Ctrl/Cmd+K) and quick capture (N).
 * One input does three things, ranked by intent:
 *  1. natural-language creation ("Déj avec Léa demain 12h30 @Café") with a
 *     live preview of what was understood;
 *  2. event search (title, place, notes), next occurrence first;
 *  3. commands, including extension actions.
 */

const TOKEN_TONES = {
  date: 'text-info', time: 'text-info', 'time-range': 'text-info', relative: 'text-info', 'part-of-day': 'text-info',
  duration: 'text-fg-muted', recurrence: 'text-success', location: 'text-warning', category: 'text-ember',
  profile: 'text-ember', tag: 'text-fg-muted', priority: 'text-danger', travel: 'text-warning', reminder: 'text-fg-muted',
};

function fold(text = '') {
  return String(text).toLocaleLowerCase('fr-FR').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Subsequence match score; 0 means no match. Word starts and contiguity score higher. */
export function fuzzyScore(query, target) {
  const q = fold(query).trim();
  const t = fold(target);
  if (!q) return 1;
  const direct = t.indexOf(q);
  if (direct !== -1) return 100 - direct + (direct === 0 || t[direct - 1] === ' ' ? 20 : 0);
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const char of q) {
    if (char === ' ') continue;
    const found = t.indexOf(char, ti);
    if (found === -1) return 0;
    streak = found === ti ? streak + 1 : 0;
    score += 1 + streak + (found === 0 || t[found - 1] === ' ' ? 3 : 0);
    ti = found + 1;
  }
  return score;
}

function iconFor(id = '') {
  if (id.includes('focus')) return Timer;
  if (id.includes('task')) return CircleCheck;
  if (id.includes('event') || id.includes('routine')) return CalendarPlus;
  if (id.includes('export')) return Download;
  if (id.includes('silent')) return BellOff;
  if (id.startsWith('nav-')) return ArrowRight;
  return Command;
}

function HighlightedInput({ value, tokens }) {
  // Mirror layer behind the transparent input: recognised fragments are tinted.
  const parts = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start < cursor) continue;
    if (token.start > cursor) parts.push(<span key={`t-${cursor}`}>{value.slice(cursor, token.start)}</span>);
    parts.push(
      <span key={`k-${token.start}`} className={cn('rounded-[3px] bg-[color-mix(in_oklab,currentColor_14%,transparent)]', TOKEN_TONES[token.type] || 'text-fg')}>
        {value.slice(token.start, token.end)}
      </span>,
    );
    cursor = token.end;
  }
  if (cursor < value.length) parts.push(<span key="rest">{value.slice(cursor)}</span>);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre text-[15px] leading-[44px] text-fg">
      {parts}
    </div>
  );
}

export default function CommandPalette({
  isOpen,
  onClose,
  actions = [],
  events = [],
  categories = [],
  mode = 'search',
  onCreate,
  onOpenEvent,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const [openedMode, setOpenedMode] = useState(mode);

  // Reset every time the palette opens (render-time adjustment, no effect).
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setOpenedMode(mode);
    }
  }

  useEffect(() => {
    if (isOpen) requestAnimationFrame(() => inputRef.current?.focus());
  }, [isOpen]);

  const parsed = useMemo(() => parseNaturalInput(query, { categories }), [query, categories]);

  const items = useMemo(() => {
    const trimmed = query.trim();
    const result = [];

    const commandMatches = actions
      .map(action => ({ action, score: fuzzyScore(trimmed, action.label) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, trimmed ? 6 : 12);

    let eventMatches = [];
    if (trimmed.length >= 2) {
      const now = new Date();
      eventMatches = events
        .map(event => ({
          event,
          score: Math.max(
            fuzzyScore(trimmed, event.title) * 2,
            event.location ? fuzzyScore(trimmed, event.location) : 0,
            event.description && fold(event.description).includes(fold(trimmed)) ? 40 : 0,
          ),
        }))
        .filter(entry => entry.score > (trimmed.length > 3 ? 20 : 8))
        .map(entry => ({ ...entry, next: getNextOccurrence(entry.event, now) }))
        .sort((a, b) => (b.next ? 1 : 0) - (a.next ? 1 : 0) || b.score - a.score || (a.next || 0) - (b.next || 0))
        .slice(0, 6);
    }

    const create = trimmed && onCreate ? [{
      type: 'create',
      id: 'create',
      kind: parsed.kind,
      title: parsed.title || trimmed,
      description: describeNaturalInput(parsed) || (parsed.kind === 'task' ? 'Tâche sans échéance' : 'Prochain créneau libre'),
    }] : [];
    const strongIntent = openedMode === 'create' || parsed.hasDate || parsed.hasTime || parsed.kind === 'task' || parsed.recurrence !== 'none';
    const commands = commandMatches.map(({ action }) => ({ type: 'command', id: action.id, action }));
    const found = eventMatches.map(({ event, next }) => ({ type: 'event', id: `ev-${event.id}`, event, next }));

    if (strongIntent || (!commands.length && !found.length)) result.push(...create, ...found, ...commands);
    else result.push(...commands, ...found, ...create);
    return result;
  }, [actions, events, onCreate, openedMode, parsed, query]);

  const safeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${safeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [safeIndex]);

  if (!isOpen) return null;

  const run = (item, { asTask = false } = {}) => {
    if (!item) return;
    if (item.type === 'create') {
      onCreate?.({ ...parsed, kind: asTask ? 'task' : parsed.kind, title: parsed.title || query.trim() });
    } else if (item.type === 'event') {
      onOpenEvent?.(item.event, item.next);
    } else {
      item.action.run();
    }
    onClose();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((safeIndex + 1) % Math.max(1, items.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((safeIndex - 1 + items.length) % Math.max(1, items.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && query.trim()) {
        run(items.find(item => item.type === 'create'), { asTask: true });
      } else {
        run(items[safeIndex]);
      }
    }
  };

  const sectionLabel = (item, index) => {
    const previous = items[index - 1];
    if (previous && previous.type === item.type) return null;
    const labels = { create: 'Créer', event: 'Événements', command: 'Commandes' };
    return <div className="ct-eyebrow px-3 pb-1 pt-2.5">{labels[item.type]}</div>;
  };

  return (
    <div
      className="ct-scrim ct-fade fixed inset-0 z-[80] flex items-start justify-center pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={openedMode === 'create' ? 'Capture rapide' : 'Palette de commandes'}
        className="ct-sheet ct-rise w-full max-w-[620px] overflow-hidden"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          {openedMode === 'create' ? <CalendarPlus size={17} className="shrink-0 text-ember" /> : <Search size={17} className="shrink-0 text-fg-subtle" />}
          <div className="relative h-11 flex-1">
            {/* The tinted mirror only lines up while the text fits without scrolling. */}
            {query.length <= 64 && <HighlightedInput value={query} tokens={parsed.tokens} />}
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={onKeyDown}
              role="combobox"
              aria-expanded="true"
              aria-controls="ct-palette-list"
              aria-activedescendant={items[safeIndex] ? `ct-palette-${safeIndex}` : undefined}
              placeholder={openedMode === 'create' ? 'Déjeuner avec Léa demain 12h30 @Café Lou' : 'Rechercher, créer « réunion lundi 10h », ou une commande…'}
              spellCheck={false}
              className={cn('absolute inset-0 w-full bg-transparent text-[15px] leading-[44px] caret-[var(--ct-fg)] outline-none placeholder:text-fg-faint', query.length <= 64 ? 'text-transparent' : 'text-fg')}
            />
          </div>
          <Kbd>Escape</Kbd>
        </div>

        <div id="ct-palette-list" ref={listRef} role="listbox" className="ct-scroll max-h-[min(420px,56vh)] overflow-y-auto p-1.5">
          {items.map((item, index) => {
            const active = index === safeIndex;
            const common = {
              id: `ct-palette-${index}`,
              role: 'option',
              'aria-selected': active,
              'data-index': index,
              onMouseMove: () => active || setActiveIndex(index),
              onClick: () => run(item),
              className: cn('ct-row flex w-full items-center gap-3 px-3 py-2 text-left', active && 'bg-pressed'),
            };
            let content;
            if (item.type === 'create') {
              const Icon = item.kind === 'task' ? CircleCheck : CalendarPlus;
              content = (
                <button type="button" {...common}>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-ember-soft text-ember"><Icon size={15} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-fg">
                      {item.kind === 'task' ? 'Nouvelle tâche' : 'Nouvel événement'} : {item.title}
                    </span>
                    <span className="flex items-center gap-1.5 truncate text-[12px] text-fg-subtle">
                      {parsed.recurrence !== 'none' && <Repeat size={11} />}
                      {parsed.location && <MapPin size={11} />}
                      {item.description}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-fg-subtle">
                    {item.kind !== 'task' && <><Kbd>Mod+Enter</Kbd> tâche</>}
                    <Kbd>Enter</Kbd>
                  </span>
                </button>
              );
            } else if (item.type === 'event') {
              content = (
                <button type="button" {...common}>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center"><span className="ct-dot" style={{ '--ev': item.event.color, width: 8, height: 8 }} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] text-fg">{item.event.title}</span>
                    <span className="block truncate text-[12px] text-fg-subtle">
                      {item.next
                        ? item.next.toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                        : `Passé · ${new Date(item.event.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}`}
                      {item.event.location ? ` · ${item.event.location}` : ''}
                    </span>
                  </span>
                  <CalendarClock size={14} className="shrink-0 text-fg-faint" />
                </button>
              );
            } else {
              const Icon = iconFor(item.id);
              content = (
                <button type="button" {...common}>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center text-fg-subtle"><Icon size={15} /></span>
                  <span className="min-w-0 flex-1 truncate text-[13.5px] text-fg">{item.action.label}</span>
                  {item.action.shortcut && <Kbd>{item.action.shortcut}</Kbd>}
                </button>
              );
            }
            return (
              <React.Fragment key={`${item.type}-${item.id}`}>
                {sectionLabel(item, index)}
                {content}
              </React.Fragment>
            );
          })}
          {items.length === 0 && (
            <div className="px-3 py-10 text-center text-[13px] text-fg-subtle">
              Tapez un événement en langage naturel, par exemple « Sport mardi 18h ».
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> naviguer</span>
          <span className="flex items-center gap-1"><Kbd>Enter</Kbd> valider</span>
          <span className="ml-auto truncate">#perso #travail · @lieu · !! priorité · « trajet 20 min »</span>
        </div>
      </div>
    </div>
  );
}
