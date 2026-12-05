import React, { Suspense, lazy, memo, useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import TimeGrid from './calendar/TimeGrid';
import { Button, IconButton, Segmented } from './ui/primitives';
import { cn } from '@/lib/utils';
import { getHolidays } from '../utils/holidays';
import DayDetails from './DayDetails';
import { playBubbleSound } from '../utils/sound';
import { getOccurrencesOnDate } from '../utils/eventUtils';
import { buildStats } from '../domain/planning';
import { buildOccurrenceIndex, formatEventDate, toDayKey, DEFAULT_CATEGORY_LEGEND } from '../domain/events';

// The map (and its tile engine) is only downloaded when the view is opened.
const RemindersMap = lazy(() => import('./RemindersMap'));

const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
// French calendars start on Monday.
const WEEK_DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const mondayIndex = (date) => (date.getDay() + 6) % 7;
function startOfWeekMonday(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - mondayIndex(date));
}
const MONTHS = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
];

const AGENDA_WINDOW_DAYS = 45;
const FOCUS_WINDOW_DAYS = 14;
const VIEW_OPTIONS = [
    ['year', 'Année'],
    ['month', 'Mois'],
    ['week', 'Semaine'],
    ['day', 'Jour'],
    ['agenda', 'Agenda'],
    ['map', 'Carte'],
];
const EMPTY_DAY = [];
// Cap the stagger so long lists still settle quickly.
const staggerDelay = (index, step = 30) => ({ animationDelay: `${Math.min(index, 8) * step}ms` });

// Day range whose occurrences the current view needs, so they are expanded once
// per navigation instead of once per rendered cell.
function getVisibleRange(view, currentDate) {
    const y = currentDate.getFullYear();
    const m = currentDate.getMonth();
    const d = currentDate.getDate();
    if (view === 'year') return [new Date(y, 0, 1), new Date(y, 11, 31)];
    if (view === 'month') return [new Date(y, m, 1), new Date(y, m + 1, 0)];
    if (view === 'week' || view === 'stats') {
        const start = startOfWeekMonday(currentDate);
        return [start, new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)];
    }
    if (view === 'agenda') return [new Date(y, m, d), new Date(y, m, d + AGENDA_WINDOW_DAYS - 1)];
    if (view === 'focus') return [new Date(y, m, d), new Date(y, m, d + FOCUS_WINDOW_DAYS - 1)];
    return [new Date(y, m, d), new Date(y, m, d)];
}

function CalendarView({ events, settings = {}, onAddEvent, onEditEvent, onDeleteEvent, onViewChange, onSettingsPatch, onMoveEvent, conflictKeys, selectedEventKey, showHolidays = true, showNamedays = true, navigationRequest = null }) {
    const [currentDate, setCurrentDate] = useState(new Date());
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [view, setView] = useState('month'); // 'year', 'month', 'week', 'day', 'agenda', 'focus', 'stats'
    const [direction, setDirection] = useState('right');
    const [now, setNow] = useState(new Date());

    // Only the day view shows the current-time line, so only tick there, aligned
    // on the minute boundary, and pause entirely while the window is hidden.
    useEffect(() => {
        if (view !== 'day' && view !== 'week') return undefined;
        let timeoutId;
        const schedule = () => {
            clearTimeout(timeoutId);
            if (document.hidden) return;
            const current = new Date();
            setNow(current);
            timeoutId = setTimeout(schedule, 60000 - (current.getSeconds() * 1000 + current.getMilliseconds()) + 50);
        };
        const handleVisibility = () => schedule();
        schedule();
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            clearTimeout(timeoutId);
            document.removeEventListener('visibilitychange', handleVisibility);
        };
    }, [view]);

    useEffect(() => {
        onViewChange?.(view);
    }, [onViewChange, view]);

    // Holidays memo (year based)
    const currentYear = currentDate.getFullYear();
    const holidays = useMemo(() => {
        return showHolidays ? getHolidays(currentYear) : [];
    }, [currentYear, showHolidays]);

    const getDaysInMonth = (date) => {
        const year = date.getFullYear();
        const month = date.getMonth();
        const days = new Date(year, month + 1, 0).getDate();
        const firstDay = mondayIndex(new Date(year, month, 1));
        return { days, firstDay };
    };

    const isToday = (date) => {
        const today = new Date();
        return date.getDate() === today.getDate() &&
            date.getMonth() === today.getMonth() &&
            date.getFullYear() === today.getFullYear();
    };

    const isSameDay = (d1, d2) => {
        return d1.getDate() === d2.getDate() &&
            d1.getMonth() === d2.getMonth() &&
            d1.getFullYear() === d2.getFullYear();
    };

    const [rangeStart, rangeEnd] = getVisibleRange(view, currentDate);
    const rangeStartKey = toDayKey(rangeStart);
    const rangeEndKey = toDayKey(rangeEnd);
    const occurrenceIndex = useMemo(
        () => buildOccurrenceIndex(events, rangeStart, rangeEnd),
        // The range is fully described by its day keys.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [events, rangeStartKey, rangeEndKey],
    );

    const getEventsForDay = useCallback((date) => {
        const key = toDayKey(date);
        if (key >= rangeStartKey && key <= rangeEndKey) return occurrenceIndex.get(key) || EMPTY_DAY;
        return getOccurrencesOnDate(events, date);
    }, [events, occurrenceIndex, rangeStartKey, rangeEndKey]);

    const categoryLegend = settings.categoryLegend || DEFAULT_CATEGORY_LEGEND;

    // Navigation
    const navigate = (dir) => {
        playBubbleSound();
        setDirection(dir === 1 ? 'right' : 'left');
        const newDate = new Date(currentDate);

        if (view === 'year') {
            newDate.setFullYear(newDate.getFullYear() + dir);
        } else if (view === 'month') {
            newDate.setMonth(newDate.getMonth() + dir);
        } else if (view === 'week') {
            newDate.setDate(newDate.getDate() + (dir * 7));
        } else if (view === 'day') {
            newDate.setDate(newDate.getDate() + dir);
        } else if (view === 'agenda') {
            newDate.setDate(newDate.getDate() + (dir * AGENDA_WINDOW_DAYS));
        } else if (view === 'focus') {
            newDate.setDate(newDate.getDate() + (dir * FOCUS_WINDOW_DAYS));
        } else if (view === 'stats') {
            newDate.setDate(newDate.getDate() + (dir * 7));
        }
        setCurrentDate(newDate);
        // Sync selected date roughly to keep context? Or keep it independent?
        // Usually keeping separate is better, but maybe update selected if it falls out of view??
        // Let's keep selectedDate independent unless clicked.
    };

    // Zoom/View Control. `viewMotion` picks the transition: zooming in grows from
    // the content, zooming out shrinks back, sibling views cross-fade.
    const [viewMotion, setViewMotion] = useState('fade');
    const changeView = useCallback((nextView, motion = 'fade') => {
        setViewMotion(motion);
        setView(nextView);
    }, []);

    const zoomOut = () => {
        if (view === 'day') changeView('week', 'zoom-out');
        else if (view === 'week') changeView('month', 'zoom-out');
        else if (view === 'month') changeView('year', 'zoom-out');
    };

    const zoomIn = (targetDate, targetView) => {
        if (targetDate) {
            setCurrentDate(targetDate);
            setSelectedDate(targetDate);
        }
        if (targetView) changeView(targetView, 'zoom-in');
    };

    // External navigation (Dexter's show_calendar tool): applied once per request.
    const appliedNavigationRef = useRef(null);
    useEffect(() => {
        if (!navigationRequest || appliedNavigationRef.current === navigationRequest) return;
        appliedNavigationRef.current = navigationRequest;
        const target = navigationRequest.date ? new Date(navigationRequest.date) : null;
        if (target && !Number.isNaN(target.getTime())) {
            setCurrentDate(target);
            setSelectedDate(target);
        }
        if (navigationRequest.view) changeView(navigationRequest.view, 'zoom-in');
    }, [navigationRequest, changeView]);

    const navAnimation = direction === 'right' ? 'animate-month-right' : 'animate-month-left';

    // Renderers
    const renderHeader = () => {
        let title = '';
        let subtitle = '';
        if (view === 'year') title = `${currentDate.getFullYear()}`;
        else if (view === 'month') title = `${MONTHS[currentDate.getMonth()]} ${currentDate.getFullYear()}`;
        else if (view === 'week') {
            // Week range
            const startOfWeek = new Date(currentDate);
            startOfWeek.setDate(currentDate.getDate() - mondayIndex(currentDate));
            const endOfWeek = new Date(startOfWeek);
            endOfWeek.setDate(startOfWeek.getDate() + 6);
            
            // Format: "Jan 1 - Jan 7, 2024" or similiar
            const short = (date) => date.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
            if (startOfWeek.getMonth() === endOfWeek.getMonth()) title = `${startOfWeek.getDate()} – ${endOfWeek.getDate()} ${MONTHS[endOfWeek.getMonth()].toLowerCase()} ${endOfWeek.getFullYear()}`;
            else title = `${startOfWeek.getDate()} ${short(startOfWeek)} – ${endOfWeek.getDate()} ${short(endOfWeek)} ${endOfWeek.getFullYear()}`;
        }
        else if (view === 'day') {
            title = `${DAYS[currentDate.getDay()]} ${currentDate.getDate()} ${MONTHS[currentDate.getMonth()]}`;
        } else if (view === 'agenda') {
            title = 'Agenda';
            const end = new Date(currentDate);
            end.setDate(currentDate.getDate() + AGENDA_WINDOW_DAYS - 1);
            subtitle = `${formatEventDate(currentDate, settings, { includeTime: false })} - ${formatEventDate(end, settings, { includeTime: false })}`;
        } else if (view === 'focus') {
            title = 'Mode focus';
            const end = new Date(currentDate);
            end.setDate(currentDate.getDate() + FOCUS_WINDOW_DAYS - 1);
            subtitle = `Priorités du ${formatEventDate(currentDate, settings, { includeTime: false })} au ${formatEventDate(end, settings, { includeTime: false })}`;
        } else if (view === 'map') {
            title = 'Carte des rappels';
            subtitle = 'Où se passent tes prochains événements';
        } else if (view === 'stats') {
            title = 'Statistiques';
            const startOfWeek = new Date(currentDate);
            startOfWeek.setDate(currentDate.getDate() - mondayIndex(currentDate));
            const endOfWeek = new Date(startOfWeek);
            endOfWeek.setDate(startOfWeek.getDate() + 6);
            subtitle = `Semaine du ${formatEventDate(startOfWeek, settings, { includeTime: false })} au ${formatEventDate(endOfWeek, settings, { includeTime: false })}`;
        }

        return (
            <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
                <button
                    type="button"
                    key={`${view}-${currentDate.toString()}`}
                    className={cn('min-w-0 text-left', navAnimation, view !== 'year' && 'cursor-zoom-out')}
                    onClick={zoomOut}
                    title={view !== 'year' ? 'Vue plus large' : undefined}
                >
                    <h2 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.015em] text-fg">
                        {title}
                    </h2>
                    {subtitle && <div className="mt-0.5 text-[12px] text-fg-subtle">{subtitle}</div>}
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                    <Segmented
                        label="Vue du calendrier"
                        size="sm"
                        value={VIEW_OPTIONS.some(([v]) => v === view) ? view : 'month'}
                        onChange={(v) => changeView(v)}
                        options={VIEW_OPTIONS.map(([v, label]) => ({ value: v, label }))}
                    />
                    {view !== 'map' && (
                        <div className="ml-1 flex items-center gap-0.5">
                            <IconButton label="Période précédente" onClick={() => navigate(-1)}><ChevronLeft size={16} /></IconButton>
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                    const today = new Date();
                                    setCurrentDate(today);
                                    setSelectedDate(today);
                                }}
                            >
                                Aujourd’hui
                            </Button>
                            <IconButton label="Période suivante" onClick={() => navigate(1)}><ChevronRight size={16} /></IconButton>
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const renderYearView = () => (
        <div key={rangeStartKey} className={`grid grid-cols-4 gap-4 flex-1 overflow-y-auto content-start p-2 ${navAnimation}`}>
            {MONTHS.map((monthName, monthIndex) => {
                const isCurrentMonth = monthIndex === new Date().getMonth() && currentDate.getFullYear() === new Date().getFullYear();
                const daysInMonth = new Date(currentDate.getFullYear(), monthIndex + 1, 0).getDate();
                const firstDayOfMonth = mondayIndex(new Date(currentDate.getFullYear(), monthIndex, 1));
                
                return (
                    <div 
                        key={monthName}
                        style={staggerDelay(monthIndex, 18)}
                        onClick={() => {
                            const d = new Date(currentDate.getFullYear(), monthIndex, 1);
                            zoomIn(d, 'month');
                        }}
                        className={`
                            caltemp-pop-in caltemp-lift p-3 rounded-xl border bg-surface-2 hover:bg-hover cursor-pointer flex flex-col gap-2
                            ${isCurrentMonth ? 'border-ember/40 bg-ember-soft' : 'border-line'}
                        `}
                    >
                        <span className={`text-sm font-bold ${isCurrentMonth ? 'text-ember' : 'text-fg'}`}>
                            {monthName}
                        </span>
                        
                        <div className="grid grid-cols-7 gap-1 text-[8px] text-center">
                             {/* Days Header */}
                            {['L','M','M','J','V','S','D'].map((d, i) => (
                                <div key={i} className="text-fg-faint">{d}</div>
                            ))}
                            
                            {/* Empty cells */}
                            {Array.from({ length: firstDayOfMonth }).map((_, i) => (
                                <div key={`e-${i}`} />
                            ))}
                            
                            {/* Days */}
                            {Array.from({ length: daysInMonth }).map((_, i) => {
                                const dayNum = i + 1;
                                const hasEvent = occurrenceIndex.has(currentDate.getFullYear() * 10000 + (monthIndex + 1) * 100 + dayNum);
                                
                                return (
                                    <div key={dayNum} className={`aspect-square flex items-center justify-center rounded-sm transition-colors duration-300 ${hasEvent ? 'bg-surface-3' : ''}`}>
                                        <span className={hasEvent ? 'text-fg' : 'text-fg-subtle'}>{dayNum}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            })}
        </div>
    );

    const renderMonthView = () => {
        const { days, firstDay } = getDaysInMonth(currentDate);
        const totalRows = Math.ceil((firstDay + days) / 7);
        const maxChips = totalRows > 5 ? 2 : 3;

        return (
            <div key={rangeStartKey} className={`flex h-full min-h-0 flex-col ${navAnimation}`}>
                <div className="grid shrink-0 grid-cols-7 pb-1.5">
                    {WEEK_DAYS.map((day) => (
                        <div key={day} className="px-2 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{day}</div>
                    ))}
                </div>
                <div
                    className="grid min-h-0 flex-1 grid-cols-7 overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--ct-line)]"
                    style={{ gridTemplateRows: `repeat(${totalRows}, minmax(0, 1fr))` }}
                    role="grid"
                    aria-label="Mois"
                >
                    {Array.from({ length: totalRows * 7 }).map((_, i) => {
                        const dayNumber = i - firstDay + 1;
                        const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), dayNumber);
                        const inMonth = dayNumber > 0 && dayNumber <= days;
                        const isTodayDate = isToday(date);
                        const isSelectedDate = isSameDay(date, selectedDate);
                        const dayEvents = getEventsForDay(date);
                        const column = i % 7;
                        const row = Math.floor(i / 7);
                        const weekend = column >= 5;

                        return (
                            <div
                                key={i}
                                role="gridcell"
                                aria-selected={isSelectedDate}
                                tabIndex={isSelectedDate ? 0 : -1}
                                onClick={() => setSelectedDate(date)}
                                onDoubleClick={(e) => {
                                    if (e.target.closest('[data-event]')) return;
                                    const d = new Date(date);
                                    d.setHours(9, 0, 0, 0);
                                    onAddEvent(d);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') zoomIn(date, 'day');
                                    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
                                    if (moves[e.key]) {
                                        e.preventDefault();
                                        const next = new Date(date);
                                        next.setDate(next.getDate() + moves[e.key]);
                                        setSelectedDate(next);
                                        if (next.getMonth() !== currentDate.getMonth()) setCurrentDate(next);
                                        requestAnimationFrame(() => e.currentTarget?.parentElement?.querySelector('[aria-selected="true"]')?.focus());
                                    }
                                }}
                                className={cn(
                                    '@container group relative flex min-h-0 flex-col gap-0.5 overflow-hidden px-1.5 pb-1 pt-1 outline-none transition-colors duration-150',
                                    column > 0 && 'border-l border-line',
                                    row > 0 && 'border-t border-line',
                                    weekend && 'bg-[color-mix(in_oklab,var(--ct-canvas)_35%,transparent)]',
                                    isSelectedDate ? 'bg-hover' : 'hover:bg-[color-mix(in_oklab,var(--ct-hover)_60%,transparent)]',
                                    !inMonth && 'opacity-45',
                                )}
                            >
                                <div className="flex items-center justify-between px-0.5">
                                    <span
                                        className={cn(
                                            'ct-num flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 text-[12px] font-medium',
                                            isTodayDate ? 'bg-ember font-semibold text-ember-fg' : isSelectedDate ? 'text-fg' : 'text-fg-muted',
                                        )}
                                    >
                                        {date.getDate() === 1 && !isTodayDate ? `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3).toLowerCase()}.` : date.getDate()}
                                    </span>
                                    <button
                                        type="button"
                                        aria-label={`Ajouter un événement le ${date.toLocaleDateString('fr-FR')}`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            const d = new Date(date);
                                            d.setHours(9, 0, 0, 0);
                                            onAddEvent(d);
                                        }}
                                        className="flex h-5 w-5 items-center justify-center rounded-[5px] text-fg-subtle opacity-0 transition-opacity hover:bg-hover hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
                                    >
                                        <Plus size={12} />
                                    </button>
                                </div>
                                <div className="flex min-h-0 flex-1 flex-col gap-[3px]">
                                    {dayEvents.slice(0, maxChips).map((ev, idx) => {
                                        const time = ev.allDay ? '' : new Date(ev.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                                        return (
                                            <button
                                                type="button"
                                                data-event
                                                key={ev.occurrenceKey || idx}
                                                onClick={(e) => { e.stopPropagation(); setSelectedDate(date); onEditEvent(ev, e.currentTarget); }}
                                                data-conflict={conflictKeys?.has(ev.occurrenceKey) || undefined}
                                                data-selected={selectedEventKey && ev.occurrenceKey === selectedEventKey || undefined}
                                                className={cn('caltemp-event-in flex min-w-0 items-center gap-1.5 px-1.5 py-[2px] text-left text-[11.5px] leading-[1.35]', ev.allDay ? 'ct-event font-medium' : 'rounded-[4px] hover:bg-hover')}
                                                style={{ ...staggerDelay(idx, 30), '--ev': ev.color || '#8b8b93' }}
                                                title={`${ev.title}${time ? ` · ${time}` : ''}`}
                                            >
                                                {!ev.allDay && <span className="ct-dot" />}
                                                <span className="min-w-0 truncate text-fg">{ev.title}</span>
                                                {/* Narrow cells keep the title; the time comes back when there is room. */}
                                                {time && <span className="ct-num ml-auto hidden shrink-0 text-[10.5px] text-fg-subtle @min-[8.5rem]:inline">{time}</span>}
                                            </button>
                                        );
                                    })}
                                    {dayEvents.length > maxChips && (
                                        <button
                                            type="button"
                                            data-event
                                            onClick={(e) => { e.stopPropagation(); zoomIn(date, 'day'); }}
                                            className="px-1.5 text-left text-[11px] font-medium text-fg-subtle hover:text-fg"
                                        >
                                            {dayEvents.length - maxChips} de plus
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    };

    const handleGridCreate = useCallback((start, durationMinutes) => {
        onAddEvent(start, durationMinutes);
    }, [onAddEvent]);

    const renderTimeGrid = (days) => (
        <div key={rangeStartKey} className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--ct-line)] ${navAnimation}`}>
            <TimeGrid
                days={days}
                getOccurrences={getEventsForDay}
                now={now}
                hourHeight={days.length > 1 ? 44 : 56}
                workHours={settings.workHours}
                conflictKeys={conflictKeys}
                selectedKey={selectedEventKey}
                onOpen={(event, element) => onEditEvent(event, element)}
                onMove={onMoveEvent}
                onCreate={handleGridCreate}
                className="pt-2"
            />
        </div>
    );

    const weekDays = useMemo(() => {
        const start = startOfWeekMonday(currentDate);
        return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rangeStartKey]);
    const singleDay = useMemo(() => [new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate())],
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [toDayKey(currentDate)]);

    const renderWeekView = () => renderTimeGrid(weekDays);
    const renderDayView = () => renderTimeGrid(singleDay);

    const getUpcomingEvents = (days = 30) => {
        const upcoming = [];
        const start = new Date(currentDate);
        start.setHours(0, 0, 0, 0);
        for (let offset = 0; offset < days; offset += 1) {
            const date = new Date(start);
            date.setDate(start.getDate() + offset);
            upcoming.push(...getEventsForDay(date));
        }
        return upcoming.sort((a, b) => new Date(a.date) - new Date(b.date));
    };

    const agendaDays = useMemo(() => {
        if (view !== 'agenda') return [];
        return Array.from({ length: AGENDA_WINDOW_DAYS }, (_, offset) => {
            const date = new Date(currentDate);
            date.setHours(0, 0, 0, 0);
            date.setDate(date.getDate() + offset);
            return {
                date,
                events: getEventsForDay(date),
            };
        }).filter(day => day.events.length > 0);
    }, [currentDate, getEventsForDay, view]);

    const renderAgendaView = () => {
        return (
            <div className="flex-1 overflow-y-auto custom-scrollbar px-4 pb-4">
                {agendaDays.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-fg-subtle">Aucun événement sur cette période.</div>
                ) : (
                    <div className="mx-auto grid w-full max-w-4xl gap-5">
                        <div className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-fg-muted">
                            Vue liste : seuls les jours avec événements sont affichés, à partir de la date sélectionnée.
                        </div>
                        {agendaDays.map(day => (
                            <section key={day.date.toISOString()} className="grid gap-2">
                                <div className="flex items-center gap-3 text-xs uppercase tracking-widest text-fg-subtle">
                                    <span className="h-px flex-1 bg-line" />
                                    <span>{formatEventDate(day.date, settings, { includeTime: false })}</span>
                                    <span className="h-px flex-1 bg-line" />
                                </div>
                                <div className="grid gap-2">
                                    {day.events.map((event, idx) => (
                                        <button
                                            key={`${event.id}-${event.date}`}
                                            onClick={() => onEditEvent(event)}
                                            style={staggerDelay(idx, 40)}
                                            className="caltemp-event-in caltemp-lift w-full text-left p-4 rounded-xl bg-surface-2 hover:bg-hover border border-line flex items-center gap-4"
                                        >
                                            <div className="w-1.5 self-stretch rounded-full" style={{ backgroundColor: event.color || categoryLegend[event.category]?.color || '#60a5fa' }} />
                                            <div className="flex-1 min-w-0">
                                                <div className="font-semibold text-fg truncate">{event.title}</div>
                                                <div className="text-xs text-fg-subtle mt-1">
                                                    {new Date(event.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                                                </div>
                                            </div>
                                            <span className="text-[11px] px-2 py-1 rounded-full border border-line text-fg-muted">
                                                {categoryLegend[event.category]?.label || event.category}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            </section>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    const renderFocusView = () => {
        const focusEvents = getUpcomingEvents(FOCUS_WINDOW_DAYS);
        const start = new Date(currentDate);
        start.setHours(0, 0, 0, 0);
        const limitFor = (days) => {
            const date = new Date(start);
            date.setDate(start.getDate() + days);
            return date;
        };
        const sections = [
            {
                title: 'Maintenant',
                hint: 'Dans les 48 prochaines heures',
                events: focusEvents.filter(event => new Date(event.date) < limitFor(2)),
            },
            {
                title: 'Cette semaine',
                hint: 'De J+2 à J+7',
                events: focusEvents.filter(event => new Date(event.date) >= limitFor(2) && new Date(event.date) < limitFor(7)),
            },
            {
                title: 'À anticiper',
                hint: 'J+7 à J+14',
                events: focusEvents.filter(event => new Date(event.date) >= limitFor(7)),
            },
        ];

        return (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4">
                <div className="mx-auto grid w-full max-w-5xl gap-4 lg:grid-cols-3">
                    {sections.map((section, sectionIndex) => (
                        <section key={section.title} className="rounded-2xl border border-line bg-surface p-4">
                            <div className="mb-4">
                                <h3 className="text-base font-semibold text-fg">{section.title}</h3>
                                <p className="mt-1 text-xs text-fg-subtle">{section.hint}</p>
                            </div>
                            <div className="grid gap-3">
                                {section.events.length === 0 ? (
                                    <div className="rounded-xl border border-dashed border-line p-4 text-sm text-fg-subtle">
                                        Rien à gérer dans ce bloc.
                                    </div>
                                ) : section.events.map((event, index) => (
                                    <button
                                        key={`${event.id}-${event.date}`}
                                        onClick={() => onEditEvent(event)}
                                        style={staggerDelay(sectionIndex * 2 + index, 40)}
                                        className={`caltemp-event-in caltemp-lift text-left rounded-xl border p-4 ${sectionIndex === 0 && index === 0 ? 'bg-surface-3 border-line-strong' : 'bg-surface-2 border-line hover:bg-hover'}`}
                                    >
                                        <div className="flex items-center gap-3">
                                            <span className="w-3 h-3 shrink-0 rounded-full" style={{ backgroundColor: event.color || categoryLegend[event.category]?.color || '#60a5fa' }} />
                                            <span className="text-xs uppercase tracking-widest text-fg-subtle">{formatEventDate(event.date, settings)}</span>
                                        </div>
                                        <div className="mt-3 text-lg font-semibold text-fg">{event.title}</div>
                                        {event.description && <p className="mt-2 line-clamp-3 text-sm text-fg-subtle">{event.description}</p>}
                                    </button>
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
            </div>
        );
    };

    const statsViewModel = useMemo(() => {
        if (view !== 'stats') return null;
        const stats = buildStats(events, currentDate);
        const maxLoad = Math.max(1, ...stats.days.map(day => day.load));
        const totalEvents = Object.values(stats.byCategory).reduce((sum, count) => sum + count, 0);
        const totalHours = Math.round(stats.days.reduce((sum, day) => sum + day.load, 0) / 60);
        const busiestDay = stats.days.reduce((best, day) => day.load > best.load ? day : best, stats.days[0]);
        const maxCategory = Math.max(1, ...Object.values(stats.byCategory));
        const categoryEntries = Object.entries({
            ...categoryLegend,
            ...Object.fromEntries(
                Object.keys(stats.byCategory)
                    .filter(key => !categoryLegend[key])
                    .map(key => [key, { label: key, color: '#60a5fa' }])
            ),
        });
        return { stats, maxLoad, totalEvents, totalHours, busiestDay, maxCategory, categoryEntries };
    }, [categoryLegend, currentDate, events, view]);

    const renderStatsView = () => {
        const {
            stats,
            maxLoad,
            totalEvents,
            totalHours,
            busiestDay,
            maxCategory,
            categoryEntries,
        } = statsViewModel || {
            stats: { days: [], byCategory: {} },
            maxLoad: 1,
            totalEvents: 0,
            totalHours: 0,
            busiestDay: { date: currentDate.toISOString(), load: 0 },
            maxCategory: 1,
            categoryEntries: Object.entries(categoryLegend),
        };
        return (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-6">
                <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-xl border border-line bg-surface-2 p-4">
                        <div className="text-xs uppercase tracking-widest text-fg-subtle">Événements</div>
                        <div className="mt-2 text-3xl font-bold text-fg">{totalEvents}</div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface-2 p-4">
                        <div className="text-xs uppercase tracking-widest text-fg-subtle">Charge</div>
                        <div className="mt-2 text-3xl font-bold text-fg">{totalHours} h</div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface-2 p-4">
                        <div className="text-xs uppercase tracking-widest text-fg-subtle">Jour le plus dense</div>
                        <div className="mt-2 text-lg font-semibold text-fg">
                            {formatEventDate(busiestDay.date, settings, { includeTime: false })}
                        </div>
                    </div>
                </div>

                <div>
                    <h3 className="text-sm uppercase tracking-widest text-fg-subtle mb-3">Charge de la semaine</h3>
                    <div className="grid grid-cols-7 gap-2 rounded-2xl border border-line bg-canvas p-3">
                        {stats.days.map(day => (
                            <div key={day.date} className="rounded-xl border border-line bg-surface-2 p-3 min-h-32 flex flex-col justify-between">
                                <div>
                                    <span className="text-xs text-fg-subtle">{formatEventDate(day.date, settings, { includeTime: false })}</span>
                                    <div className="mt-1 text-sm font-semibold text-fg">{new Date(day.date).getDate()}</div>
                                </div>
                                <div
                                    className="h-14 rounded-lg transition-[background-color] duration-500 shadow-inner"
                                    style={{
                                        backgroundColor: `rgba(59, 130, 246, ${0.15 + (day.load / maxLoad) * 0.65})`,
                                        boxShadow: day.load ? 'inset 0 0 22px rgba(255,255,255,0.08)' : undefined,
                                    }}
                                />
                                <span className="text-xs text-fg-muted">{Math.round(day.load / 60)} h · {day.count}</span>
                            </div>
                        ))}
                    </div>
                </div>
                <div>
                    <h3 className="text-sm uppercase tracking-widest text-fg-subtle mb-3">Répartition</h3>
                    <div className="grid gap-3">
                        {categoryEntries.map(([key, meta]) => (
                            <div key={key} className="rounded-xl border border-line bg-surface-2 p-3">
                                <div className="flex items-center justify-between gap-3">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span className="w-2.5 h-2.5 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
                                        <span className="truncate text-sm text-fg">{meta.label}</span>
                                    </div>
                                    <span className="text-sm font-semibold text-fg">{stats.byCategory[key] || 0}</span>
                                </div>
                                <div className="mt-3 h-2 rounded-full bg-surface-2 overflow-hidden">
                                    <div
                                        className="caltemp-bar h-full w-full rounded-full"
                                        style={{
                                            transform: `scaleX(${(stats.byCategory[key] || 0) / maxCategory})`,
                                            backgroundColor: meta.color,
                                        }}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        );
    };

    const { events: selectedEvents, holiday: selectedHoliday } = useMemo(() => {
        const day = selectedDate.getDate();
        const dEvents = getEventsForDay(selectedDate);
        
        let dHoliday = null;
        if (showHolidays) {
            const year = selectedDate.getFullYear();
            const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
            const dayStr = String(day).padStart(2, '0');
            const dateStr = `${year}-${month}-${dayStr}`;
            // Simple lookup in current holiday list (might be inaccurate if year differs)
            // But good enough for consistent UI
            dHoliday = holidays.find(h => h.date === dateStr);
        }
        return { events: dEvents, holiday: dHoliday };
    }, [selectedDate, getEventsForDay, showHolidays, holidays]);

    return (
        <div className="flex h-full overflow-hidden text-fg">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden px-5 pb-4 pt-3">
                {renderHeader()}
                
                <div key={view} className={`caltemp-view-${viewMotion} flex-1 flex flex-col min-h-0 overflow-hidden`}>
                    {view === 'year' && renderYearView()}
                    {view === 'month' && renderMonthView()}
                    {view === 'week' && renderWeekView()}
                    {view === 'day' && renderDayView()}
                    {view === 'agenda' && renderAgendaView()}
                    {view === 'focus' && renderFocusView()}
                    {view === 'stats' && renderStatsView()}
                    {view === 'map' && (
                        <Suspense fallback={<div className="flex-1 animate-pulse rounded-xl bg-surface" />}>
                            <RemindersMap
                                events={events}
                                settings={settings}
                                onEditEvent={onEditEvent}
                                onSettingsPatch={onSettingsPatch}
                            />
                        </Suspense>
                    )}
                </div>
            </div>

            {/* Day Details Panel - Hide in Day View to avoid duplication, OR keep it? 
                User might want consistent layout. Let's keep it visible except maybe in Day view where it's redundant?
                Actually, the Day View above is just a center list. 
                Let's hide the side panel in Day View to give more space.
            */}
            {!['day', 'week', 'agenda', 'focus', 'stats', 'map'].includes(view) && (
                <DayDetails
                    date={selectedDate}
                    events={selectedEvents}
                    holiday={selectedHoliday}
                    showNamedays={showNamedays}
                    onEditEvent={onEditEvent}
                    onDeleteEvent={onDeleteEvent}
                    settings={settings}
                />
            )}
        </div>
    );
}

export default memo(CalendarView);
