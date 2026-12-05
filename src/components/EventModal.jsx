import React, { Suspense, lazy, useState, useEffect, useMemo, useDeferredValue } from 'react';
import { X, Calendar, Clock, AlignLeft, Bell, Trash2, Tag, ListChecks, Plus, ChevronDown, ChevronUp, Sparkles, AlertTriangle, MapPin, Search, Loader2 } from 'lucide-react';
import CustomDatePicker from './CustomDatePicker';
import CustomTimePicker from './CustomTimePicker';
import CustomRecurrenceSelect from './CustomRecurrenceSelect';
import { DEFAULT_CATEGORY_LEGEND, inferCategory, normalizeGeo } from '../domain/events';
import CustomSelect from './CustomSelect';
import { findConflicts, suggestTimeSlots } from '../domain/smartScheduling';
import { isGeocodableLocation, parseCoordinates, project } from '../domain/geo';
import { getGeocoder } from '../services/geocoding';

const SlippyMap = lazy(() => import('./SlippyMap'));
// Default picker view: metropolitan France.
const toView = (lat, lng, zoom) => {
    const { x, y } = project(lat, lng);
    return { cx: x, cy: y, zoom };
};
const PICKER_DEFAULT_VIEW = toView(46.6, 2.4, 5);

const toTimeString = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export default function EventModal({ isOpen, onClose, onSave, onDelete, initialDate, initialDurationMinutes = null, initialEvent, settings = {}, events = [] }) {
    const [title, setTitle] = useState('');
    const [date, setDate] = useState('');
    const [time, setTime] = useState('12:00');
    const [description, setDescription] = useState('');
    const [reminder, setReminder] = useState(false);
    const [recurrence, setRecurrence] = useState('none');
    const [isDeleting, setIsDeleting] = useState(false);
    const [category, setCategory] = useState('perso');
    const [durationMinutes, setDurationMinutes] = useState(60);
    const [tags, setTags] = useState('');
    const [todos, setTodos] = useState([]);
    const [newTodo, setNewTodo] = useState('');
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [location, setLocation] = useState('');
    const [geo, setGeo] = useState(null);
    const [showMapPicker, setShowMapPicker] = useState(false);
    const [geoSearch, setGeoSearch] = useState({ status: 'idle', message: '' });
    // Bumped when a search moves the pin, so the map recentres; plain clicks don't.
    const [pickerFocus, setPickerFocus] = useState(0);
    const [profile, setProfile] = useState('');
    const [travelMinutes, setTravelMinutes] = useState('');
    const [caldavTarget, setCaldavTarget] = useState('');
    // Opened from one occurrence of a series: edit just it, or the whole series.
    const [scope, setScope] = useState('series');
    const isSeriesOccurrence = Boolean(initialEvent?.occurrenceKey && initialEvent.recurrence && initialEvent.recurrence !== 'none');

    const profiles = settings.profiles || [];
    const caldavAccounts = (settings.caldavAccounts || []).filter(account => account.enabled && !account.readOnly && account.calendarUrl);
    const linkedAccount = initialEvent?.caldav?.accountId
        ? (settings.caldavAccounts || []).find(account => account.id === initialEvent.caldav.accountId)
        : null;

    const categoryLegend = settings.categoryLegend || DEFAULT_CATEGORY_LEGEND;
    const categoryOptions = Object.entries(categoryLegend).map(([key, meta]) => ({
        value: key,
        label: meta.label,
        color: meta.color,
    }));

    useEffect(() => {
        if (isOpen) {
            if (initialEvent) {
                setTitle(initialEvent.title);
                const fromOccurrence = Boolean(initialEvent.occurrenceKey && initialEvent.recurrence && initialEvent.recurrence !== 'none');
                setScope(fromOccurrence ? 'occurrence' : 'series');
                const d = new Date(fromOccurrence ? initialEvent.date : (initialEvent.originalDate || initialEvent.date));

                // Use local time for correct display date/time
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                setDate(`${y}-${m}-${day}`);

                const hours = String(d.getHours()).padStart(2, '0');
                const mins = String(d.getMinutes()).padStart(2, '0');
                setTime(`${hours}:${mins}`);

                setDescription(initialEvent.description || '');
                setReminder(initialEvent.reminder || false);
                setRecurrence(initialEvent.recurrence || 'none');
                setCategory(initialEvent.category || inferCategory(initialEvent.title));
                setDurationMinutes(initialEvent.durationMinutes || 60);
                setProfile(initialEvent.profile || '');
                setTravelMinutes(initialEvent.travelMinutes ?? '');
                setTags((initialEvent.tags || []).join(', '));
                setTodos(initialEvent.todos || []);
                setLocation(initialEvent.location || '');
                setGeo(normalizeGeo(initialEvent.geo));
                setShowMapPicker(false);
                setGeoSearch({ status: 'idle', message: '' });
                setShowAdvanced(Boolean(
                    initialEvent.recurrence && initialEvent.recurrence !== 'none'
                    || initialEvent.category
                    || (initialEvent.tags || []).length
                    || (initialEvent.todos || []).length
                ));
            } else if (initialDate) {
                // Use local time for new event from calendar selection
                const y = initialDate.getFullYear();
                const m = String(initialDate.getMonth() + 1).padStart(2, '0');
                const day = String(initialDate.getDate()).padStart(2, '0');
                setDate(`${y}-${m}-${day}`);

                // Keep an explicit time from the caller (e.g. day view "+1h");
                // a bare day falls back to the best suggested slot, then 09:00.
                const hasExplicitTime = initialDate.getHours() !== 0 || initialDate.getMinutes() !== 0;
                const [bestSlot] = hasExplicitTime ? [] : suggestTimeSlots(events, {
                    date: initialDate,
                    durationMinutes: 60,
                    category: 'perso',
                    limit: 1,
                });
                setTime(hasExplicitTime ? toTimeString(initialDate) : bestSlot?.time || '09:00');
                setTitle('');
                setDescription('');
                setReminder(false);
                setRecurrence('none');
                setCategory('perso');
                setDurationMinutes(initialDurationMinutes || 60);
                setProfile(settings.activeProfile && settings.activeProfile !== 'all' ? settings.activeProfile : '');
                setTravelMinutes('');
                setCaldavTarget(caldavAccounts.find(account => account.defaultTarget)?.id || '');
                setTags('');
                setTodos([]);
                setLocation('');
                setGeo(null);
                setShowMapPicker(false);
                setGeoSearch({ status: 'idle', message: '' });
                setShowAdvanced(false);
            }
        } else {
            // Reset state when closed
            setIsDeleting(false);
        }
        // Only re-initialise when the modal opens or its target changes, not on
        // every background event update.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, initialDate, initialEvent]);

    useEffect(() => {
        if (!isOpen) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
                event.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    // Smart scheduling: typing in the title must stay instant, so the scorer
    // runs on a deferred copy of the inputs.
    const deferredTitle = useDeferredValue(title);
    const slotDate = useMemo(() => {
        if (!date) return null;
        const [y, m, d] = date.split('-').map(Number);
        return y && m && d ? new Date(y, m - 1, d) : null;
    }, [date]);

    const suggestions = useMemo(() => {
        if (!isOpen || !slotDate) return [];
        return suggestTimeSlots(events, {
            date: slotDate,
            durationMinutes: Number(durationMinutes) || 60,
            category,
            title: deferredTitle,
            excludeId: initialEvent?.id,
            limit: 3,
        });
    }, [isOpen, slotDate, events, durationMinutes, category, deferredTitle, initialEvent?.id]);

    const conflicts = useMemo(() => {
        if (!isOpen || !date || !time) return [];
        return findConflicts(events, new Date(`${date}T${time}`), Number(durationMinutes) || 60, {
            excludeId: initialEvent?.id,
        });
    }, [isOpen, date, time, events, durationMinutes, initialEvent?.id]);

    const handleLocationChange = (value) => {
        setLocation(value);
        setGeoSearch({ status: 'idle', message: '' });
        // A pin placed by hand stays; any other position followed the old text.
        if (geo?.source !== 'manual') setGeo(null);
    };

    const handleGeoSearch = async () => {
        const query = location.trim();
        const typed = parseCoordinates(query);
        if (typed) {
            setGeo({ lat: typed.lat, lng: typed.lng, source: 'manual' });
            setPickerFocus(n => n + 1);
            setShowMapPicker(true);
            return;
        }
        if (!isGeocodableLocation(query)) {
            setGeoSearch({ status: 'error', message: 'Ce lieu ne peut pas être placé sur une carte.' });
            return;
        }
        setGeoSearch({ status: 'loading', message: '' });
        try {
            const geocoder = await getGeocoder();
            const hit = await geocoder.geocode(query);
            if (!hit) {
                setGeoSearch({ status: 'error', message: 'Lieu introuvable : précise l’adresse ou clique sur la carte.' });
                setShowMapPicker(true);
                return;
            }
            setGeo({ lat: hit.lat, lng: hit.lng, source: 'geocoded', ...(hit.label && { label: hit.label }) });
            setGeoSearch({ status: 'idle', message: '' });
            setPickerFocus(n => n + 1);
            setShowMapPicker(true);
        } catch {
            setGeoSearch({ status: 'error', message: 'Recherche impossible pour le moment.' });
        }
    };

    // Coordinates typed in the location field count as a position too.
    const typedPosition = useMemo(() => (geo ? null : parseCoordinates(location)), [geo, location]);
    const position = geo || typedPosition;
    const pickerPoints = useMemo(() => (position ? [{
        key: 'picked',
        ...project(position.lat, position.lng),
        color: categoryLegend[category]?.color || '#3b82f6',
        label: location || 'Position choisie',
    }] : []), [position, category, categoryLegend, location]);

    const changeScope = (next) => {
        if (next === scope || !initialEvent) return;
        setScope(next);
        // The date shown follows the scope: this occurrence, or the series' first one.
        const d = new Date(next === 'occurrence' ? initialEvent.date : (initialEvent.originalDate || initialEvent.date));
        setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
        setTime(toTimeString(d));
    };
    const editsOccurrence = isSeriesOccurrence && scope === 'occurrence';

    const handleDeleteClick = () => {
        if (isDeleting) {
            if (onDelete) {
                onDelete(initialEvent.id, editsOccurrence ? { occurrenceDate: initialEvent.date } : undefined);
                onClose();
            }
        } else {
            setIsDeleting(true);
        }
    };
    
    const handleSubmit = (e) => {
        e.preventDefault();
        const eventDate = new Date(`${date}T${time}`);

        onSave({
            id: initialEvent?.id || Date.now().toString(),
            title,
            date: eventDate.toISOString(),
            description,
            reminder,
            recurrence,
            category,
            color: categoryLegend[category]?.color || '#22c55e',
            durationMinutes: Number(durationMinutes) || 60,
            tags: tags.split(',').map(tag => tag.trim()).filter(Boolean),
            todos,
            location: location.trim(),
            geo,
            examMeta: category === 'examen' ? { revisionPlanEnabled: true } : null,
            profile: profile || null,
            travelMinutes: travelMinutes === '' ? null : Math.max(0, Number(travelMinutes) || 0),
            // New events: explicit target (null = this device only). Existing ones keep their link.
            ...(!initialEvent && { caldav: caldavTarget ? { accountId: caldavTarget, href: null } : null }),
            ...(initialEvent?.notifiedOccurrences && !editsOccurrence && { notifiedOccurrences: initialEvent.notifiedOccurrences })
        }, editsOccurrence ? { scope: 'occurrence', occurrenceDate: initialEvent.date } : undefined);
        onClose();
    };

    if (!isOpen) return null;

    return (
        <div className="ct-scrim ct-fade fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={initialEvent ? 'Modifier l’événement' : 'Nouvel événement'}>
            <div className="ct-sheet ct-scroll max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-[14px] p-6" style={{ viewTransitionName: 'ct-event-morph' }}>
                <div className="flex justify-between items-start gap-4 mb-6">
                    <div>
                        <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-fg">
                            {initialEvent ? 'Modifier l\'événement' : 'Nouvel événement'}
                        </h2>
                        <p className="mt-1 text-[13px] text-fg-subtle">
                            Renseigne l’essentiel maintenant. Les détails restent disponibles juste en dessous.
                        </p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-[7px] p-1.5 text-fg-subtle transition-colors hover:bg-hover hover:text-fg">
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    {isSeriesOccurrence && (
                        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-surface-2 px-3 py-2.5">
                            <span className="text-[13px] text-fg-muted">Événement récurrent</span>
                            <div role="radiogroup" aria-label="Portée des modifications" className="flex rounded-[7px] bg-canvas p-0.5">
                                {[['occurrence', 'Cette occurrence'], ['series', 'Toute la série']].map(([value, label]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        role="radio"
                                        aria-checked={scope === value}
                                        onClick={() => changeScope(value)}
                                        className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors ${scope === value ? 'bg-surface-3 text-fg shadow-ct-sm' : 'text-fg-subtle hover:text-fg'}`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    <section className="space-y-3">
                        <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ember-soft text-xs font-semibold text-ember">1</span>
                            <h3 className="text-sm font-semibold uppercase tracking-wider text-white/55">L’essentiel</h3>
                        </div>
                        <input
                            type="text"
                            placeholder="Ex. Cours de maths, devoir à rendre, rendez-vous..."
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ct-ember-line)] transition-all"
                            autoFocus
                            required
                        />

                        <div className="relative rounded-xl border border-white/10 bg-white/5 transition-all focus-within:ring-2 focus-within:ring-blue-500/50">
                            <AlignLeft className="absolute left-3 top-4 text-white/30" size={18} />
                            <textarea
                                placeholder="Note ou détails utiles (optionnel)"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="block w-full min-h-[108px] resize-none bg-transparent pl-10 pr-4 py-4 leading-relaxed text-white placeholder-white/30 focus:outline-none"
                            />
                        </div>

                        <div className="space-y-2">
                            <div className="flex gap-2">
                                <div className="relative min-w-0 flex-1">
                                    <MapPin className={`absolute left-3 top-3 ${geo ? 'text-blue-300' : 'text-white/30'}`} size={18} />
                                    <input
                                        type="text"
                                        placeholder="Lieu (adresse, ville, coordonnées ou lien de carte)"
                                        aria-label="Lieu"
                                        value={location}
                                        onChange={(e) => handleLocationChange(e.target.value)}
                                        className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ct-ember-line)] transition-all"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={handleGeoSearch}
                                    disabled={!location.trim() || geoSearch.status === 'loading'}
                                    title="Localiser ce lieu via OpenStreetMap"
                                    aria-label="Localiser ce lieu"
                                    className="shrink-0 rounded-xl border border-white/10 bg-white/5 px-3 text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-40"
                                >
                                    {geoSearch.status === 'loading' ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowMapPicker(prev => !prev)}
                                    aria-expanded={showMapPicker}
                                    className={`shrink-0 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                                        showMapPicker ? 'border-blue-400/50 bg-blue-500/20 text-white' : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white'
                                    }`}
                                >
                                    Carte
                                </button>
                            </div>
                            {geoSearch.status === 'error' && (
                                <p className="text-xs text-amber-200/80">{geoSearch.message}</p>
                            )}
                            {showMapPicker && (
                                <div className="space-y-1.5">
                                    <Suspense fallback={<div className="h-56 animate-pulse rounded-xl bg-white/[0.04]" />}>
                                        <SlippyMap
                                            className="h-56 w-full rounded-xl border border-white/10"
                                            points={pickerPoints}
                                            fitKey={pickerFocus && geo ? `focus-${pickerFocus}` : ''}
                                            initialView={position ? toView(position.lat, position.lng, 14) : PICKER_DEFAULT_VIEW}
                                            theme={settings.theme === 'light' ? 'light' : 'dark'}
                                            onMapClick={({ lat, lng }) => setGeo({ lat, lng, source: 'manual' })}
                                        />
                                    </Suspense>
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-white/40">
                                        <span>{position ? `Position : ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}` : 'Clique sur la carte pour placer l’événement.'}</span>
                                        {geo && (
                                            <button type="button" onClick={() => setGeo(null)} className="font-medium text-white/55 hover:text-white">
                                                Retirer la position
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </section>

                    <section className="space-y-3">
                        <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ember-soft text-xs font-semibold text-ember">2</span>
                            <h3 className="text-sm font-semibold uppercase tracking-wider text-white/55">Quand ?</h3>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="relative z-20 min-w-0">
                                <Calendar className="absolute left-3 top-3 text-white/30 z-10 pointer-events-none" size={18} />
                                <CustomDatePicker
                                    value={date}
                                    onChange={setDate}
                                />
                            </div>
                            <div className="relative z-20 min-w-0">
                                <Clock className="absolute left-3 top-3 text-white/30 z-10 pointer-events-none" size={18} />
                                <CustomTimePicker
                                    value={time}
                                    onChange={setTime}
                                />
                            </div>
                        </div>

                        {conflicts.length > 0 && (
                            <div role="alert" className="caltemp-event-in flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
                                <span>
                                    Chevauche {conflicts.length > 1 ? `${conflicts.length} événements` : 'un événement'} :{' '}
                                    {conflicts.slice(0, 2).map(event => event.title).join(', ')}
                                    {conflicts.length > 2 ? '…' : ''}
                                </span>
                            </div>
                        )}

                        {suggestions.length > 0 && (
                            <div className="space-y-2" aria-label="Créneaux suggérés">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-white/45">
                                    <Sparkles size={13} className="text-blue-300" />
                                    Créneaux suggérés
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {suggestions.map((slot, index) => {
                                        const active = slot.time === time;
                                        return (
                                            <button
                                                key={slot.time}
                                                type="button"
                                                onClick={() => setTime(slot.time)}
                                                title={slot.reasons.join(' · ') || 'Créneau libre'}
                                                style={{ animationDelay: `${index * 50}ms` }}
                                                className={`caltemp-event-in caltemp-slot-chip rounded-full border px-3 py-1.5 text-xs font-semibold ${
                                                    active
                                                        ? 'border-blue-400/60 bg-blue-500/25 text-white'
                                                        : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white'
                                                }`}
                                            >
                                                {slot.time} – {slot.endTime}
                                                {slot.reasons[0] && (
                                                    <span className="ml-1.5 font-normal text-white/45">· {slot.reasons[0]}</span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </section>

                    <div className="flex items-center gap-3 p-3 bg-white/5 rounded-xl cursor-pointer hover:bg-white/10 transition-colors" onClick={() => setReminder(!reminder)}>
                        <div className={`p-2 rounded-full ${reminder ? 'bg-blue-500 text-white' : 'bg-white/10 text-white/30'}`}>
                            <Bell size={16} />
                        </div>
                        <div className="flex-1">
                            <div className="text-sm font-medium text-white">Alerte</div>
                            <div className="text-xs text-white/40">Recevoir un rappel pour ne pas l’oublier</div>
                        </div>
                        <div className={`w-5 h-5 rounded border ${reminder ? 'bg-blue-500 border-blue-500' : 'border-white/30'} flex items-center justify-center`}>
                            {reminder && <div className="w-2.5 h-2.5 bg-white rounded-sm" />}
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowAdvanced(prev => !prev)}
                        className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left text-sm font-medium text-white/75 hover:bg-white/[0.07] hover:text-white transition-colors"
                        aria-expanded={showAdvanced}
                    >
                        <span>{showAdvanced ? 'Masquer les options avancées' : 'Afficher les options avancées'}</span>
                        {showAdvanced ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>

                    {showAdvanced && (
                        <section className="space-y-4 rounded-xl border border-white/10 bg-black/15 p-4">
                            <h3 className="text-sm font-semibold uppercase tracking-wider text-white/55">Options avancées</h3>

                            {!editsOccurrence && (
                                <div className="grid grid-cols-1 gap-2 relative z-10">
                                    <label className="text-sm font-medium text-white/70 ml-1">Récurrence</label>
                                    <CustomRecurrenceSelect
                                        value={recurrence}
                                        onChange={setRecurrence}
                                    />
                                </div>
                            )}

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <label className="grid min-w-0 gap-2 text-sm text-white/70">
                                    Catégorie
                                    <CustomSelect
                                        value={category}
                                        onChange={setCategory}
                                        options={categoryOptions}
                                        ariaLabel="Type d'événement"
                                    />
                                </label>
                                <label className="grid min-w-0 gap-2 text-sm text-white/70">
                                    Durée
                                    <input
                                        type="number"
                                        min="5"
                                        step="5"
                                        value={durationMinutes}
                                        onChange={(e) => setDurationMinutes(e.target.value)}
                                        className="min-h-11 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-[var(--ct-ember-line)]"
                                    />
                                </label>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {profiles.length > 0 && (
                                    <label className="grid min-w-0 gap-2 text-sm text-fg-muted">
                                        Profil
                                        <CustomSelect
                                            value={profile}
                                            onChange={setProfile}
                                            options={[{ value: '', label: 'Selon la catégorie' }, ...profiles.map(item => ({ value: item.id, label: item.label, color: item.color }))]}
                                            ariaLabel="Profil"
                                        />
                                    </label>
                                )}
                                <label className="grid min-w-0 gap-2 text-sm text-fg-muted">
                                    Trajet (min)
                                    <input
                                        type="number"
                                        min="0"
                                        step="5"
                                        value={travelMinutes}
                                        placeholder={settings.travel?.home ? 'Estimé depuis le domicile' : 'Aucun'}
                                        onChange={(e) => setTravelMinutes(e.target.value)}
                                        className="min-h-11 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ct-ember-line)]"
                                    />
                                </label>
                            </div>

                            {!initialEvent && caldavAccounts.length > 0 && (
                                <label className="grid min-w-0 gap-2 text-sm text-fg-muted">
                                    Agenda
                                    <CustomSelect
                                        value={caldavTarget}
                                        onChange={setCaldavTarget}
                                        options={[{ value: '', label: 'Sur cet appareil uniquement' }, ...caldavAccounts.map(account => ({ value: account.id, label: `${account.label} (CalDAV)`, color: account.color }))]}
                                        ariaLabel="Agenda de destination"
                                    />
                                </label>
                            )}
                            {linkedAccount && (
                                <p className="text-xs text-fg-subtle">
                                    Synchronisé avec {linkedAccount.label}{initialEvent.caldav?.readOnly ? ' (lecture seule : les modifications restent locales)' : ''}.
                                </p>
                            )}

                            <div className="relative">
                                <Tag className="absolute left-3 top-3 text-white/30" size={18} />
                                <input
                                    type="text"
                                    placeholder="Tags séparés par des virgules"
                                    value={tags}
                                    onChange={(e) => setTags(e.target.value)}
                                    className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ct-ember-line)] transition-all"
                                />
                            </div>

                            <div className="p-3 bg-white/5 rounded-xl border border-white/5 space-y-2">
                                <div className="flex items-center gap-2 text-sm font-medium text-white/80">
                                    <ListChecks size={16} /> Mini todo-list
                                </div>
                                <div className="flex gap-2">
                            <input
                                value={newTodo}
                                onChange={(e) => setNewTodo(e.target.value)}
                                placeholder="Ajouter une tâche"
                                className="flex-1 bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/30 focus:outline-none"
                            />
                            <button
                                type="button"
                                onClick={() => {
                                    if (!newTodo.trim()) return;
                                    setTodos(prev => [...prev, { id: Date.now().toString(), title: newTodo.trim(), done: false }]);
                                    setNewTodo('');
                                }}
                                className="p-2 bg-blue-500 hover:bg-blue-600 rounded-lg text-white"
                            >
                                <Plus size={16} />
                            </button>
                        </div>
                        {todos.map(todo => (
                            <label key={todo.id} className="flex items-center gap-2 text-sm text-white/70">
                                <input
                                    type="checkbox"
                                    checked={todo.done}
                                    onChange={(e) => setTodos(prev => prev.map(item => item.id === todo.id ? { ...item, done: e.target.checked } : item))}
                                />
                                <span className={todo.done ? 'line-through opacity-50' : ''}>{todo.title}</span>
                            </label>
                        ))}
                            </div>
                        </section>
                    )}

                    <div className="flex justify-between items-center gap-3 mt-6">
                        {initialEvent ? (
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={handleDeleteClick}
                                    className={`px-4 py-2 text-sm font-medium rounded-lg transition-all flex items-center gap-2 ${
                                        isDeleting 
                                        ? 'bg-red-500 text-white hover:bg-red-600' 
                                        : 'text-red-400 hover:text-red-300 hover:bg-red-500/10'
                                    }`}
                                >
                                    <Trash2 size={16} />
                                    {isDeleting ? 'Confirmer ?' : editsOccurrence ? 'Supprimer cette occurrence' : 'Supprimer'}
                                </button>
                                {isDeleting && (
                                    <button
                                        type="button"
                                        onClick={() => setIsDeleting(false)}
                                        className="px-3 py-2 text-sm font-medium text-white/50 hover:text-white rounded-lg transition-colors"
                                    >
                                        <X size={16} />
                                    </button>
                                )}
                            </div>
                        ) : <div />}
                        
                        <div className="flex gap-3">
                            <button
                                type="button"
                                onClick={onClose}
                            className="px-4 py-2 text-sm font-medium text-white/70 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
                        >
                            Annuler
                        </button>
                        <button
                            type="submit"
                            className="ct-press rounded-[8px] bg-ember px-5 py-2 text-sm font-medium text-ember-fg transition-colors hover:brightness-110"
                        >
                            Enregistrer
                        </button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
