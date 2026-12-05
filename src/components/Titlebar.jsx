import React from 'react';
import { X, Minus, Square, Undo2, Redo2, History, BellOff } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cn } from '@/lib/utils';
import { IconButton } from './ui/primitives';

/*
 * Custom window chrome. The whole bar is a Tauri drag region; interactive
 * children stop the mousedown so they never start a window drag. Double-click
 * toggles maximise like native title bars.
 */

const getAppWindow = () => {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
};

function TrafficLights() {
  const lights = [
    { label: 'Fermer', color: '#ff5f57', icon: X, action: () => getAppWindow()?.close() },
    { label: 'Réduire', color: '#febc2e', icon: Minus, action: () => getAppWindow()?.minimize() },
    { label: 'Agrandir', color: '#28c840', icon: Square, action: () => getAppWindow()?.toggleMaximize() },
  ];
  return (
    <div className="group/lights flex gap-2" onMouseDown={(e) => e.stopPropagation()}>
      {lights.map(({ label, color, icon: Icon, action }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={label}
          onClick={(e) => {
            e.stopPropagation();
            action();
          }}
          className="flex h-3 w-3 cursor-default items-center justify-center rounded-full shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.25)] active:brightness-90"
          style={{ background: color }}
        >
          <Icon size={7} strokeWidth={3} className="text-black/55 opacity-0 transition-opacity group-hover/lights:opacity-100" />
        </button>
      ))}
    </div>
  );
}

function WindowsControls() {
  const controls = [
    { label: 'Réduire', icon: Minus, action: () => getAppWindow()?.minimize(), hover: 'hover:bg-hover' },
    { label: 'Agrandir', icon: Square, action: () => getAppWindow()?.toggleMaximize(), hover: 'hover:bg-hover', size: 11 },
    { label: 'Fermer', icon: X, action: () => getAppWindow()?.close(), hover: 'hover:bg-[#c42b1c] hover:text-white' },
  ];
  return (
    <div className="flex h-full" onMouseDown={(e) => e.stopPropagation()}>
      {controls.map(({ label, icon: Icon, action, hover, size = 14 }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={label}
          onClick={(e) => {
            e.stopPropagation();
            action();
          }}
          className={cn('flex h-full w-[46px] items-center justify-center text-fg-muted transition-colors duration-100', hover)}
        >
          <Icon size={size} strokeWidth={1.6} />
        </button>
      ))}
    </div>
  );
}

export default function Titlebar({
  style = 'macos',
  title = 'Caltemp',
  notificationBadge = 0,
  canUndo = false,
  canRedo = false,
  undoLabel = '',
  redoLabel = '',
  onUndo,
  onRedo,
  onOpenHistory,
  silent = false,
}) {
  if (style === 'none') return null;

  const handleDoubleClick = async (e) => {
    if (e.target.closest('button')) return;
    await getAppWindow()?.toggleMaximize();
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={handleDoubleClick}
      className="relative z-50 flex h-[var(--ct-titlebar-h)] w-full shrink-0 cursor-default select-none items-center border-b border-line bg-panel"
    >
      <div data-tauri-drag-region className={cn('flex h-full items-center gap-3', style === 'macos' ? 'pl-4 pr-2' : 'pl-3 pr-2')}>
        {style === 'macos' && <TrafficLights />}
        {style !== 'macos' && (
          <span data-tauri-drag-region className="flex items-center gap-2 text-[12.5px] font-semibold tracking-tight text-fg">
            <span aria-hidden="true" className="h-3 w-3 rounded-[4px] bg-ember" />
            Caltemp
          </span>
        )}
      </div>

      <div data-tauri-drag-region className="pointer-events-none absolute inset-x-0 flex justify-center">
        <span data-tauri-drag-region className="truncate text-[12.5px] font-medium text-fg-subtle">{title}</span>
      </div>

      <div data-tauri-drag-region className="flex-1" />

      <div className="relative z-10 flex items-center gap-0.5 pr-2" onMouseDown={(e) => e.stopPropagation()}>
        {silent && (
          <span className="mr-1 flex items-center gap-1 rounded-[5px] px-1.5 text-[11px] text-fg-subtle" title="Mode silencieux">
            <BellOff size={12} />
            {notificationBadge > 0 && <span className="ct-num">{notificationBadge}</span>}
          </span>
        )}
        <IconButton label={undoLabel ? `Annuler : ${undoLabel}` : 'Annuler'} shortcut="Ctrl+Z" disabled={!canUndo} onClick={onUndo} size="sm">
          <Undo2 size={14} />
        </IconButton>
        <IconButton label={redoLabel ? `Rétablir : ${redoLabel}` : 'Rétablir'} shortcut="Ctrl+Maj+Z" disabled={!canRedo} onClick={onRedo} size="sm">
          <Redo2 size={14} />
        </IconButton>
        <IconButton label="Historique des modifications" onClick={onOpenHistory} size="sm">
          <History size={14} />
        </IconButton>
      </div>

      {style === 'windows' && <WindowsControls />}
    </header>
  );
}
