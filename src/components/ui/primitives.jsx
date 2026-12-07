import React, { forwardRef, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/*
 * Caltemp primitives. Small, dependency-free and token-based (see
 * src/styles/design-system.css). Radix/shadcn are used where behaviour is
 * non-trivial (dialogs, tooltips); everything here is plain buttons and spans.
 */

const BUTTON_VARIANTS = {
  primary: 'bg-ember text-ember-fg hover:brightness-110 shadow-ct-sm',
  secondary: 'bg-surface-2 text-fg hover:bg-surface-3 shadow-[inset_0_0_0_1px_var(--ct-line)]',
  ghost: 'text-fg-muted hover:text-fg hover:bg-hover',
  danger: 'bg-[color-mix(in_oklab,var(--ct-danger)_14%,transparent)] text-danger hover:bg-[color-mix(in_oklab,var(--ct-danger)_22%,transparent)]',
  outline: 'text-fg shadow-[inset_0_0_0_1px_var(--ct-line-strong)] hover:bg-hover',
};
const BUTTON_SIZES = {
  xs: 'h-6 px-2 text-[11.5px] gap-1 rounded-[6px]',
  sm: 'h-7 px-2.5 text-[12.5px] gap-1.5 rounded-[7px]',
  md: 'h-8 px-3 text-[13px] gap-2 rounded-[8px]',
  lg: 'h-10 px-4 text-sm gap-2 rounded-[10px]',
};

export const Button = forwardRef(function Button({ variant = 'secondary', size = 'md', className, children, type = 'button', ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'ct-press inline-flex shrink-0 select-none items-center justify-center font-medium whitespace-nowrap transition-[background-color,color,filter,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-40',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});

export const IconButton = forwardRef(function IconButton({ label, size = 'md', active = false, className, children, shortcut, ...props }, ref) {
  const sizes = { sm: 'h-6 w-6 rounded-[6px]', md: 'h-7 w-7 rounded-[7px]', lg: 'h-9 w-9 rounded-[9px]' };
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      data-active={active || undefined}
      className={cn(
        'ct-press inline-flex shrink-0 items-center justify-center text-fg-subtle transition-colors duration-150 hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-35',
        active && 'bg-pressed text-fg',
        sizes[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

export function formatShortcut(shortcut = '') {
  return String(shortcut)
    .replace(/CommandOrControl|CmdOrCtrl|Mod/g, isMac ? '⌘' : 'Ctrl')
    .replace(/Control|Ctrl/g, isMac ? '⌃' : 'Ctrl')
    .replace(/Shift/g, isMac ? '⇧' : 'Maj')
    .replace(/Alt|Option/g, isMac ? '⌥' : 'Alt')
    .replace(/Enter/g, '↵')
    .replace(/Escape/g, 'Échap')
    .replace(/Space/g, isMac ? '␣' : 'Espace');
}

export function Kbd({ children, className }) {
  const keys = String(children).split('+');
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {keys.map((key, index) => (
        <kbd key={`${key}-${index}`} className="ct-kbd">{formatShortcut(key)}</kbd>
      ))}
    </span>
  );
}

/**
 * Segmented control with a sliding indicator. Keyboard: arrows move the
 * selection (radiogroup semantics).
 */
export function Segmented({ options, value, onChange, size = 'md', className, label }) {
  const containerRef = useRef(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const measure = () => {
      const node = container.querySelector(`[data-value="${CSS.escape(String(value))}"]`);
      if (!node) return;
      setIndicator(prev => (prev.left === node.offsetLeft && prev.width === node.offsetWidth ? prev : { left: node.offsetLeft, width: node.offsetWidth }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [value, options]);

  const onKeyDown = (event) => {
    const index = options.findIndex(option => option.value === value);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = options[(index + (event.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length];
      onChange(next.value);
    }
  };

  const heights = { sm: 'h-6 text-[11.5px]', md: 'h-7 text-[12.5px]' };
  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('relative inline-flex items-center rounded-[8px] bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_var(--ct-line)]', className)}
    >
      <span
        aria-hidden="true"
        className="absolute top-0.5 bottom-0.5 left-0 rounded-[6px] bg-surface-3 shadow-ct-sm transition-[transform,width] duration-200 ease-ct-out"
        style={{ width: indicator.width, transform: `translateX(${indicator.left}px)`, opacity: indicator.width ? 1 : 0 }}
      />
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          data-value={option.value}
          onClick={() => onChange(option.value)}
          title={option.title}
          className={cn(
            'relative z-10 inline-flex items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors duration-150',
            heights[size],
            option.value === value ? 'text-fg' : 'text-fg-subtle hover:text-fg-muted',
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ children, tone = 'neutral', className }) {
  const tones = {
    neutral: 'bg-surface-3 text-fg-muted',
    ember: 'bg-ember-soft text-ember',
    danger: 'bg-[color-mix(in_oklab,var(--ct-danger)_15%,transparent)] text-danger',
    warning: 'bg-[color-mix(in_oklab,var(--ct-warning)_15%,transparent)] text-warning',
    success: 'bg-[color-mix(in_oklab,var(--ct-success)_15%,transparent)] text-success',
    info: 'bg-[color-mix(in_oklab,var(--ct-info)_15%,transparent)] text-info',
  };
  return (
    <span className={cn('inline-flex h-[18px] items-center gap-1 rounded-[5px] px-1.5 text-[10.5px] font-semibold tracking-wide', tones[tone], className)}>
      {children}
    </span>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-40',
        checked ? 'bg-ember' : 'bg-surface-3 shadow-[inset_0_0_0_1px_var(--ct-line-strong)]',
      )}
    >
      <span
        className={cn(
          'absolute left-[2px] h-[14px] w-[14px] rounded-full bg-[#fff] shadow-sm transition-transform duration-200 ease-ct-spring',
          checked && 'translate-x-[12px]',
        )}
      />
    </button>
  );
}

export function SectionHeader({ eyebrow, title, description, actions, className }) {
  return (
    <div className={cn('flex items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="ct-eyebrow mb-1">{eyebrow}</div>}
        <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.015em] text-fg">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-fg-subtle">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-10 text-center', className)}>
      {icon && <div className="mb-1 text-fg-faint">{icon}</div>}
      <div className="text-[13.5px] font-medium text-fg-muted">{title}</div>
      {description && <p className="max-w-xs text-[12.5px] leading-relaxed text-fg-subtle">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Panel({ className, children, ...props }) {
  return (
    <section className={cn('rounded-[12px] bg-surface shadow-ct-md', className)} {...props}>
      {children}
    </section>
  );
}

export function Field({ label, hint, children, className }) {
  return (
    <label className={cn('grid gap-1.5', className)}>
      <span className="text-[12px] font-medium text-fg-muted">{label}</span>
      {children}
      {hint && <span className="text-[11.5px] text-fg-subtle">{hint}</span>}
    </label>
  );
}

export const TextInput = forwardRef(function TextInput({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-8 w-full rounded-[8px] bg-surface-2 px-2.5 text-[13px] text-fg placeholder:text-fg-faint shadow-[inset_0_0_0_1px_var(--ct-line)] outline-none transition-shadow focus:shadow-[inset_0_0_0_1px_var(--ct-ember-line),0_0_0_3px_var(--ct-ember-soft)]',
        className,
      )}
      {...props}
    />
  );
});
