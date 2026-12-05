import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, CircleCheck, CornerDownLeft } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cn } from '@/lib/utils';
import { describeNaturalInput, parseNaturalInput } from './domain/naturalLanguage';
import { Kbd } from './components/ui/primitives';
import { resolveTheme } from './hooks/useAppearance';

/*
 * The floating system-wide capture box (own webview, label "quick-capture").
 * It parses as you type for the preview, then hands the raw text to the main
 * window, which owns the data and re-parses with the user's categories.
 */

const hide = () => invoke('quick_capture_hide').catch(() => getCurrentWindow().hide());

export default function QuickCaptureWindow() {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(null);
  const inputRef = useRef(null);
  const parsed = useMemo(() => parseNaturalInput(text), [text]);

  useEffect(() => {
    const theme = resolveTheme(localStorage.getItem('caltemp-theme') || 'dark');
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    let unlisten = null;
    listen('caltemp-quick-capture-open', () => {
      setSent(null);
      setText('');
      requestAnimationFrame(() => inputRef.current?.focus());
    }).then(fn => { unlisten = fn; });
    const onBlur = () => hide();
    window.addEventListener('blur', onBlur);
    return () => {
      unlisten?.();
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const submit = async (asTask) => {
    const value = text.trim();
    if (!value) return;
    await emitTo('main', 'caltemp-quick-capture-submit', { text: value, asTask });
    setSent(asTask || parsed.kind === 'task' ? 'task' : 'event');
    setText('');
    setTimeout(hide, 650);
  };

  const isTask = parsed.kind === 'task';

  return (
    <div className="flex h-screen w-screen items-start justify-center p-3" data-tauri-drag-region>
      <div className="ct-rise w-full overflow-hidden rounded-[14px] bg-panel shadow-ct-lg ring-1 ring-[var(--ct-line-strong)]">
        <div className="flex items-center gap-3 px-4" data-tauri-drag-region>
          {isTask ? <CircleCheck size={18} className="shrink-0 text-ember" /> : <CalendarPlus size={18} className="shrink-0 text-ember" />}
          <input
            ref={inputRef}
            autoFocus
            value={text}
            onChange={(event) => { setText(event.target.value); setSent(null); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); hide(); }
              if (event.key === 'Enter') { event.preventDefault(); submit(event.metaKey || event.ctrlKey); }
            }}
            placeholder="Déjeuner avec Léa demain 12h30 @Bistrot · Rendre le rapport avant vendredi !!"
            aria-label="Capture rapide"
            className="h-14 min-w-0 flex-1 bg-transparent text-[17px] text-fg outline-none placeholder:text-fg-faint"
          />
        </div>
        <div className="flex min-h-[40px] items-center gap-3 border-t border-line px-4 text-[12.5px]">
          {sent ? (
            <span className="ct-fade text-success">{sent === 'task' ? 'Tâche ajoutée' : 'Événement ajouté'} dans Caltemp</span>
          ) : text.trim() ? (
            <span className="min-w-0 flex-1 truncate text-fg-muted">{describeNaturalInput(parsed)}</span>
          ) : (
            <span className="flex-1 text-fg-subtle">Écrivez naturellement : date, heure, durée, lieu, #catégorie, !priorité.</span>
          )}
          <span className={cn('ml-auto flex shrink-0 items-center gap-3 text-fg-subtle', sent && 'opacity-0')}>
            <span className="flex items-center gap-1"><CornerDownLeft size={12} /> {isTask ? 'Tâche' : 'Événement'}</span>
            <span className="flex items-center gap-1"><Kbd>Mod+Enter</Kbd> Tâche</span>
            <span className="flex items-center gap-1"><Kbd>Esc</Kbd></span>
          </span>
        </div>
      </div>
    </div>
  );
}
