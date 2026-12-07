import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CloudRain, Coffee, Minimize2, Pause, Play, SkipForward, Square, Volume2, VolumeX, Waves, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton, Segmented } from './ui/primitives';
import { focusStateAt, formatCountdown } from '../domain/focus';
import { playAmbient, setAmbientVolume, stopAmbient } from '../lib/ambientSound';

/*
 * Ambient focus mode: a full-window, low-stimulus surface with one timer ring.
 * Without a running session it shows the setup (Pomodoro or a single block,
 * optional task). The ring ticks once per second only while this overlay is
 * visible; the rest of the app derives the phase from the clock.
 */

const AMBIENTS = [
  { value: 'none', label: 'Silence', icon: <VolumeX size={13} /> },
  { value: 'rain', label: 'Pluie', icon: <CloudRain size={13} /> },
  { value: 'brown', label: 'Bruit brun', icon: <Waves size={13} /> },
  { value: 'cafe', label: 'Café', icon: <Coffee size={13} /> },
];

const PHASE_LABELS = { work: 'Concentration', break: 'Pause', 'long-break': 'Grande pause', done: 'Terminé' };

function useSecondTick(active) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return undefined;
    let timer = null;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    const onVisibility = () => {
      clearTimeout(timer);
      if (!document.hidden) tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active]);
  return now;
}

function Ring({ progress, phase }) {
  const radius = 132;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg width="300" height="300" viewBox="0 0 300 300" aria-hidden="true" className="absolute inset-0">
      <circle cx="150" cy="150" r={radius} fill="none" stroke="var(--ct-line)" strokeWidth="3" />
      <circle
        cx="150"
        cy="150"
        r={radius}
        fill="none"
        stroke={phase === 'work' ? 'var(--ct-ember)' : 'var(--ct-success)'}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - progress)}
        transform="rotate(-90 150 150)"
        style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.4s ease' }}
      />
    </svg>
  );
}

function Setup({ settings, tasks, initialTaskId, onStart, onClose }) {
  const [mode, setMode] = useState('pomodoro');
  const [duration, setDuration] = useState(50);
  const [taskId, setTaskId] = useState(initialTaskId || '');
  const [label, setLabel] = useState('');
  const openTasks = tasks.filter(task => !task.done).slice(0, 30);
  const task = openTasks.find(item => item.id === taskId);

  return (
    <div className="ct-rise flex w-[420px] flex-col gap-5">
      <div className="text-center">
        <div className="ct-eyebrow">Mode concentration</div>
        <h2 className="mt-1 text-[24px] font-semibold tracking-[-0.02em] text-fg">Sur quoi travaillez-vous ?</h2>
      </div>
      <input
        autoFocus
        value={task ? task.title : label}
        onChange={(event) => { setTaskId(''); setLabel(event.target.value); }}
        placeholder="Intention de la session"
        aria-label="Intention de la session"
        onKeyDown={(event) => event.key === 'Enter' && onStart({ mode, durationMinutes: duration, taskId: taskId || null, label: task?.title || label })}
        className="h-11 rounded-[10px] bg-surface px-3.5 text-center text-[15px] text-fg shadow-ct-md outline-none placeholder:text-fg-faint focus:shadow-[0_0_0_1px_var(--ct-ember-line)]"
      />
      {openTasks.length > 0 && (
        <div className="flex max-h-[96px] flex-wrap justify-center gap-1.5 overflow-hidden">
          {openTasks.slice(0, 6).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTaskId(item.id === taskId ? '' : item.id)}
              aria-pressed={item.id === taskId}
              className={cn('max-w-[190px] truncate rounded-full px-2.5 py-1 text-[12px] transition-colors', item.id === taskId ? 'bg-ember-soft text-ember' : 'bg-surface text-fg-muted hover:bg-surface-2')}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col items-center gap-3">
        <Segmented
          value={mode}
          onChange={setMode}
          label="Type de session"
          options={[
            { value: 'pomodoro', label: `Pomodoro ${settings.workMinutes}/${settings.breakMinutes}` },
            { value: 'focus', label: 'Bloc unique' },
          ]}
        />
        {mode === 'focus' && (
          <div className="flex gap-1">
            {[25, 50, 90, 120].map(minutes => (
              <button
                key={minutes}
                type="button"
                aria-pressed={duration === minutes}
                onClick={() => setDuration(minutes)}
                className={cn('ct-num h-7 rounded-[7px] px-2.5 text-[12.5px]', duration === minutes ? 'bg-pressed text-fg' : 'text-fg-subtle hover:bg-hover')}
              >
                {minutes} min
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-center gap-2">
        <Button variant="ghost" onClick={onClose}>Annuler</Button>
        <Button variant="primary" onClick={() => onStart({ mode, durationMinutes: duration, taskId: taskId || null, label: task?.title || label })}>
          <Play size={14} /> Commencer
        </Button>
      </div>
    </div>
  );
}

export default function FocusMode({
  open,
  session,
  settings,
  tasks = [],
  nextEvent,
  initialTaskId,
  onStart,
  onPause,
  onResume,
  onSkip,
  onStop,
  onClose,
  onAmbientChange,
}) {
  const now = useSecondTick(open && Boolean(session));
  const state = useMemo(() => (session ? focusStateAt(session, now) : null), [session, now]);
  const ambient = settings.ambientSound;
  const closeRef = useRef(null);

  // Ambient sound plays while a work phase runs (paused/break = silence).
  const shouldPlay = Boolean(session && state && state.phase === 'work' && !state.paused && ambient !== 'none');
  useEffect(() => {
    if (shouldPlay) playAmbient(ambient, settings.ambientVolume);
    else stopAmbient();
  }, [shouldPlay, ambient, settings.ambientVolume]);
  useEffect(() => () => stopAmbient(), []);
  useEffect(() => { setAmbientVolume(settings.ambientVolume); }, [settings.ambientVolume]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (session && event.key === ' ' && event.target === document.body) {
        event.preventDefault();
        if (state?.paused) onResume(); else onPause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, session, state?.paused, onClose, onPause, onResume]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mode concentration"
      className="ct-fade fixed inset-x-0 bottom-0 top-[var(--ct-titlebar-h)] z-[80] flex flex-col items-center justify-center bg-canvas"
    >
      <div className="absolute right-4 top-4 flex gap-1">
        {session && (
          <IconButton ref={closeRef} label="Réduire (la session continue)" shortcut="Esc" onClick={onClose}>
            <Minimize2 size={15} />
          </IconButton>
        )}
        {!session && (
          <IconButton label="Fermer" shortcut="Esc" onClick={onClose}><X size={15} /></IconButton>
        )}
      </div>

      {!session ? (
        <Setup settings={settings} tasks={tasks} initialTaskId={initialTaskId} onStart={onStart} onClose={onClose} />
      ) : (
        <div className="ct-rise flex flex-col items-center gap-7">
          <div className="text-center">
            <div className={cn('ct-eyebrow', state.phase === 'work' ? 'text-ember' : 'text-success')}>
              {PHASE_LABELS[state.phase]}{session.mode === 'pomodoro' && state.phase !== 'done' ? ` · cycle ${state.cycle}` : ''}
            </div>
            {session.label && <h2 className="mt-1.5 max-w-[520px] truncate text-[18px] font-medium text-fg">{session.label}</h2>}
          </div>

          <div className="relative flex h-[300px] w-[300px] items-center justify-center">
            <Ring progress={state.progress} phase={state.phase} />
            <div className="flex flex-col items-center">
              <span className="ct-num text-[64px] font-light leading-none tracking-[-0.03em] text-fg" aria-live="off">
                {state.done ? '00:00' : formatCountdown(state.remainingMs)}
              </span>
              {state.paused && <span className="mt-2 text-[12px] text-fg-subtle">En pause</span>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {state.done ? (
              <Button variant="primary" onClick={onStop}>Terminer et enregistrer</Button>
            ) : (
              <>
                <Button variant="secondary" size="lg" onClick={state.paused ? onResume : onPause} aria-label={state.paused ? 'Reprendre' : 'Pause'}>
                  {state.paused ? <Play size={15} /> : <Pause size={15} />}
                  {state.paused ? 'Reprendre' : 'Pause'}
                </Button>
                {session.mode === 'pomodoro' && (
                  <IconButton size="lg" label="Phase suivante" onClick={onSkip}><SkipForward size={16} /></IconButton>
                )}
                <IconButton size="lg" label="Arrêter la session" onClick={onStop}><Square size={15} /></IconButton>
              </>
            )}
          </div>

          <div className="flex flex-col items-center gap-2">
            <Segmented size="sm" value={ambient} onChange={(value) => onAmbientChange({ ambientSound: value })} options={AMBIENTS} label="Ambiance sonore" />
            {ambient !== 'none' && (
              <label className="flex items-center gap-2 text-[11.5px] text-fg-subtle">
                <Volume2 size={12} />
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.ambientVolume}
                  onChange={(event) => onAmbientChange({ ambientVolume: Number(event.target.value) })}
                  aria-label="Volume de l’ambiance"
                  className="w-28 accent-[var(--ct-ember)]"
                />
              </label>
            )}
          </div>
        </div>
      )}

      {nextEvent && (
        <div className="absolute bottom-5 text-[12px] text-fg-subtle">
          Prochain : <span className="text-fg-muted">{nextEvent.title}</span>{' '}
          {new Date(nextEvent.date).toDateString() === new Date().toDateString() ? 'à' : new Date(nextEvent.date).toLocaleDateString('fr-FR', { weekday: 'long' }) + ' à'}{' '}
          {new Date(nextEvent.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
        </div>
      )}
    </div>
  );
}
