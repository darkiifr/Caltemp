import React, { memo, useState, useEffect } from 'react';
import { Clock, Calendar, Gift, AlertCircle } from 'lucide-react';
import { getNameDay } from '../utils/namedays';
import { playBubbleSound } from '../utils/sound';
import { formatEventDate } from '../domain/events';

function EventCountdown({ date }) {
    const [timeLeft, setTimeLeft] = useState('');
    const [status, setStatus] = useState('future'); // future, now, past

    useEffect(() => {
        let timeoutId;
        const target = new Date(date).getTime();

        // Adaptive tick: seconds are only shown during the last hour, so further
        // away we re-render once per minute; past events stop ticking entirely and
        // a hidden window does not tick at all.
        const tick = () => {
            clearTimeout(timeoutId);
            const diff = target - Date.now();

            if (diff < -60000) { // 1 minute past
                setStatus('past');
                setTimeLeft('Passé');
                return;
            }
            if (diff <= 0) {
                setStatus('now');
                setTimeLeft('Maintenant');
                timeoutId = setTimeout(tick, diff + 60000 + 50);
                return;
            }

            setStatus('future');

            const days = Math.floor(diff / (1000 * 60 * 60 * 24));
            const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
            const seconds = Math.floor((diff % (1000 * 60)) / 1000);
            const showSeconds = diff < 60 * 60 * 1000;

            const parts = [];
            if (days > 0) parts.push(`${days}j`);
            if (hours > 0) parts.push(`${hours}h`);
            if (minutes > 0 || !showSeconds) parts.push(`${minutes}m`);
            if (showSeconds) parts.push(`${seconds}s`);

            setTimeLeft(parts.join(' '));

            if (document.hidden) return;
            const unit = showSeconds ? 1000 : 60000;
            timeoutId = setTimeout(tick, (diff % unit) || unit);
        };

        const handleVisibility = () => {
            if (!document.hidden) tick();
        };

        tick();
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            clearTimeout(timeoutId);
            document.removeEventListener('visibilitychange', handleVisibility);
        };
    }, [date]);

    if (status === 'past') return <span className="text-fg-subtle text-xs">Terminé</span>;
    if (status === 'now') return <span className="text-success text-xs font-bold animate-pulse">En cours</span>;

    return (
        <div className="flex items-center gap-1 text-xs text-ember font-mono bg-ember-soft px-2 py-1 rounded-md">
            <Clock size={12} />
            {timeLeft}
        </div>
    );
}

function DayDetails({ date, events, holiday, showNamedays, onEditEvent, onDeleteEvent, settings = {} }) {
    const [contextMenu, setContextMenu] = useState(null);
    const nameDay = showNamedays ? getNameDay(date) : null;

    const formattedDate = formatEventDate(date, settings, { includeTime: false });

    // Sort events by time
    const sortedEvents = [...events].sort((a, b) => new Date(a.date) - new Date(b.date));

    useEffect(() => {
        const handleClick = () => setContextMenu(null);
        window.addEventListener('click', handleClick);
        return () => window.removeEventListener('click', handleClick);
    }, []);

    const handleContextMenu = (e, event) => {
        e.preventDefault();
        e.stopPropagation();
        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            event
        });
    };

    return (
        <div className="w-80 bg-surface/30 backdrop-blur-xl border-l border-line flex flex-col h-full animate-in slide-in-from-right duration-300 relative">
            <div className="p-6 border-b border-line">
                <h3 className="text-xl font-bold text-fg capitalize leading-tight">
                    {formattedDate}
                </h3>

                <div className="mt-4 space-y-2">
                    {holiday && (
                        <div className="flex items-center gap-2 text-ember bg-ember-soft px-3 py-2 rounded-xl border border-ember/40">
                            <Gift size={16} />
                            <span className="font-medium">{holiday.name}</span>
                        </div>
                    )}

                    {nameDay && (
                        <div className="flex items-center gap-2 text-ember bg-ember-soft px-3 py-2 rounded-xl border border-ember/40">
                            <Calendar size={16} />
                            <span className="font-medium">Fête : St {nameDay}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                <h4 className="text-xs font-medium text-fg-muted uppercase tracking-wider px-2">
                    Événements ({events.length})
                </h4>

                {sortedEvents.length === 0 ? (
                    <div className="text-center py-10 text-fg-subtle">
                        <p>Aucun événement</p>
                    </div>
                ) : (
                    sortedEvents.map((event, index) => (
                        <div
                            key={`${event.occurrenceKey || event.id}`}
                            style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
                            onContextMenu={(e) => handleContextMenu(e, event)}
                            onClick={() => { playBubbleSound(); onEditEvent && onEditEvent(event); }}
                            className="caltemp-event-in caltemp-lift bg-surface-2 hover:bg-hover border border-line rounded-xl p-4 group cursor-pointer select-none"
                        >
                            <div className="flex justify-between items-start mb-2">
                                <h5 className="font-medium text-fg truncate pr-2">{event.title}</h5>
                                <span className="text-xs text-fg-muted whitespace-nowrap">
                                    {new Date(event.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            </div>

                            {event.description && (
                                <p className="text-sm text-fg-muted mb-3 line-clamp-2">
                                    {event.description}
                                </p>
                            )}

                            <div className="flex justify-between items-center mt-2">
                                <EventCountdown date={event.date} />
                                {event.reminder && (
                                    <AlertCircle size={14} className="text-warning" />
                                )}
                            </div>
                        </div>
                    ))
                )}
            </div>

            {/* Context Menu */}
            {contextMenu && (
                <div
                    style={{ top: contextMenu.y, left: contextMenu.x }}
                    className="fixed z-50 bg-surface-2 border border-line rounded-lg shadow-xl py-1 min-w-[160px] animate-in fade-in zoom-in-95 duration-100"
                >
                    <button
                        onClick={() => onEditEvent && onEditEvent(contextMenu.event)}
                        className="w-full text-left px-4 py-2 text-sm text-fg hover:bg-hover transition-colors"
                    >
                        Modifier
                    </button>
                    {contextMenu.event.recurrence && contextMenu.event.recurrence !== 'none' && (
                        <button
                            onClick={() => onDeleteEvent && onDeleteEvent(contextMenu.event.id, { occurrenceDate: contextMenu.event.date })}
                            className="w-full text-left px-4 py-2 text-sm text-danger hover:bg-danger/10 transition-colors"
                        >
                            Supprimer cette occurrence
                        </button>
                    )}
                    <button
                        onClick={() => onDeleteEvent && onDeleteEvent(contextMenu.event.id)}
                        className="w-full text-left px-4 py-2 text-sm text-danger hover:bg-danger/10 transition-colors"
                    >
                        {contextMenu.event.recurrence && contextMenu.event.recurrence !== 'none' ? 'Supprimer toute la série' : 'Supprimer'}
                    </button>
                </div>
            )}
        </div>
    );
}

export default memo(DayDetails);
