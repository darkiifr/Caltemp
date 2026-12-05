import React, { useEffect } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { Button, EmptyState, IconButton } from './ui/primitives';

function relativeTime(at, now = Date.now()) {
  const minutes = Math.round((now - at) / 60000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  const date = new Date(at);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' · ' + date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

const SOURCE_LABELS = { user: null, dexter: 'Dexter', quick: 'Capture rapide', plan: 'Planification' };

/** Right-hand sheet listing the modification history, newest first. */
export default function HistoryPanel({ open, history, onClose, onRevert, onUndo, onRedo }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const entries = [...history.past].reverse();

  return (
    <>
      <div className="ct-scrim ct-fade fixed inset-0 z-[70]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Historique des modifications"
        className="ct-sheet ct-slide-in fixed bottom-2 right-2 top-[calc(var(--ct-titlebar-h)+8px)] z-[71] flex w-[360px] flex-col overflow-hidden rounded-[12px]"
      >
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <History size={15} className="text-fg-subtle" />
          <h2 className="flex-1 text-[14px] font-semibold text-fg">Historique</h2>
          <IconButton label="Fermer" shortcut="Esc" size="sm" onClick={onClose}><X size={14} /></IconButton>
        </header>
        <div className="flex gap-2 border-b border-line px-4 py-2">
          <Button size="xs" variant="secondary" disabled={!history.past.length} onClick={onUndo}>Annuler la dernière</Button>
          <Button size="xs" variant="ghost" disabled={!history.future.length} onClick={onRedo}>Rétablir</Button>
        </div>
        <ol className="ct-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {!entries.length && (
            <EmptyState icon={<History size={20} />} title="Aucune modification" description="Les créations, modifications et suppressions d’événements apparaîtront ici. Elles sont conservées sur cet appareil." />
          )}
          {entries.map((entry, index) => (
            <li key={entry.id} className="group flex items-start gap-3 rounded-[8px] px-2.5 py-2 hover:bg-hover">
              <span className="relative mt-1.5 flex h-2 w-2 shrink-0">
                <span className={index === 0 ? 'h-2 w-2 rounded-full bg-ember' : 'h-2 w-2 rounded-full bg-fg-faint'} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] text-fg">{entry.label}</div>
                <div className="mt-0.5 flex gap-2 text-[11.5px] text-fg-subtle">
                  <span>{relativeTime(entry.at)}</span>
                  {SOURCE_LABELS[entry.source] && <span>· {SOURCE_LABELS[entry.source]}</span>}
                  <span>· {entry.changes.length} élément{entry.changes.length > 1 ? 's' : ''}</span>
                </div>
              </div>
              <Button
                size="xs"
                variant="ghost"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => onRevert(entry)}
                title="Restaurer les éléments concernés tels qu’ils étaient avant cette modification"
              >
                <RotateCcw size={12} /> Restaurer
              </Button>
            </li>
          ))}
        </ol>
      </aside>
    </>
  );
}
