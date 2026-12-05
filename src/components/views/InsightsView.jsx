import React, { memo, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Lightbulb, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton, SectionHeader, Segmented } from '../ui/primitives';
import { buildWeeklyReview, computeTimeAnalytics, formatMinutes, startOfWeek } from '../../domain/insights';

const DAY_MS = 86400000;
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const SHORT_DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

function Delta({ value }) {
  if (value === null || value === undefined) return <span className="text-[11.5px] text-fg-faint">—</span>;
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus;
  return (
    <span className={cn('ct-num inline-flex items-center gap-0.5 text-[11.5px]', value > 0 ? 'text-success' : value < 0 ? 'text-danger' : 'text-fg-subtle')}>
      <Icon size={12} /> {value > 0 ? '+' : ''}{value} %
    </span>
  );
}

function Metric({ label, value, hint, delta }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <span className="text-[11.5px] text-fg-subtle">{label}</span>
      <span className="ct-num text-[22px] font-semibold tracking-[-0.02em] text-fg">{value}</span>
      <span className="flex items-center gap-2 text-[11.5px] text-fg-subtle">
        {delta !== undefined && <Delta value={delta} />}
        {hint}
      </span>
    </div>
  );
}

function BarList({ items, total, colorFor, labelFor }) {
  if (!items.length) return <p className="px-1 py-6 text-center text-[12.5px] text-fg-subtle">Aucun événement minuté sur la période.</p>;
  const max = Math.max(...items.map(item => item.minutes), 1);
  return (
    <ul className="grid gap-2">
      {items.slice(0, 8).map(item => (
        <li key={item.key} className="grid grid-cols-[110px_1fr_92px] items-center gap-3 text-[12.5px]">
          <span className="flex min-w-0 items-center gap-2 text-fg-muted">
            <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: colorFor(item.key) }} />
            <span className="truncate">{labelFor(item.key)}</span>
          </span>
          <span className="relative h-[7px] overflow-hidden rounded-full bg-surface-2">
            <span
              className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-ct-out"
              style={{ width: `${(item.minutes / max) * 100}%`, background: colorFor(item.key) }}
            />
          </span>
          <span className="ct-num whitespace-nowrap text-right text-fg-subtle">
            {formatMinutes(item.minutes)}
            {total ? <span className="ml-1 text-fg-faint">{Math.round((item.minutes / total) * 100)}%</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function WeekdayBars({ data }) {
  const ordered = WEEKDAY_ORDER.map(day => data.find(entry => entry.day === day));
  const max = Math.max(...ordered.map(entry => entry.minutes), 60);
  return (
    <div className="flex h-[132px] items-end gap-2" role="img" aria-label="Temps planifié par jour de la semaine">
      {ordered.map(entry => (
        <div key={entry.day} className="flex flex-1 flex-col items-center gap-1.5">
          <span className="ct-num text-[10.5px] text-fg-faint">{entry.minutes ? formatMinutes(entry.minutes) : ''}</span>
          <div className="flex h-[92px] w-full items-end">
            <div
              className="w-full rounded-t-[4px] bg-ember/80 transition-[height] duration-500 ease-ct-out"
              style={{ height: `${Math.max(entry.minutes ? 3 : 0, (entry.minutes / max) * 100)}%` }}
            />
          </div>
          <span className="text-[11px] text-fg-subtle">{SHORT_DAYS[entry.day]}</span>
        </div>
      ))}
    </div>
  );
}

function Heatmap({ heatmap }) {
  const hours = Array.from({ length: 16 }, (_, i) => i + 7);
  const max = Math.max(...heatmap.flat(), 1);
  return (
    <div role="img" aria-label="Répartition horaire du temps planifié" className="grid gap-[3px]" style={{ gridTemplateColumns: `34px repeat(${hours.length}, minmax(0, 1fr))` }}>
      <span />
      {hours.map(hour => (
        <span key={hour} className="ct-num text-center text-[9.5px] text-fg-faint">{hour % 3 === 0 ? `${hour}h` : ''}</span>
      ))}
      {WEEKDAY_ORDER.map(day => (
        <React.Fragment key={day}>
          <span className="text-[10.5px] leading-[16px] text-fg-subtle">{SHORT_DAYS[day]}</span>
          {hours.map(hour => {
            const value = heatmap[day][hour];
            return (
              <span
                key={hour}
                title={`${SHORT_DAYS[day]} ${hour}h : ${value} min`}
                className="h-4 rounded-[3px]"
                style={{ background: value ? `color-mix(in oklch, var(--ct-ember) ${Math.round(15 + (value / max) * 85)}%, transparent)` : 'var(--ct-surface-2)' }}
              />
            );
          })}
        </React.Fragment>
      ))}
    </div>
  );
}

function Panel({ title, children, className }) {
  return (
    <section className={cn('rounded-[10px] bg-surface p-4 shadow-ct-md', className)}>
      <h3 className="mb-3 text-[13px] font-semibold text-fg">{title}</h3>
      {children}
    </section>
  );
}

function InsightsView({ events, tasks, focusLog, now, settings, onPlanTasks, onStartFocus }) {
  const [range, setRange] = useState('week');
  const [offset, setOffset] = useState(0);

  const period = useMemo(() => {
    if (range === 'week') {
      const start = new Date(startOfWeek(now).getTime() + offset * 7 * DAY_MS);
      return { start, end: new Date(start.getTime() + 7 * DAY_MS) };
    }
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return { start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1) };
  }, [now, offset, range]);

  const analytics = useMemo(() => computeTimeAnalytics({
    events, tasks, focusLog, start: period.start, end: period.end, profiles: settings.profiles, workHours: settings.workHours,
  }), [events, tasks, focusLog, period, settings.profiles, settings.workHours]);

  const review = useMemo(() => buildWeeklyReview({
    events, tasks, focusLog, now, profiles: settings.profiles, workHours: settings.workHours, categoryLegend: settings.categoryLegend,
  }), [events, tasks, focusLog, now, settings.profiles, settings.workHours, settings.categoryLegend]);

  const legend = settings.categoryLegend || {};
  const profileMap = Object.fromEntries((settings.profiles || []).map(profile => [profile.id, profile]));
  const periodLabel = range === 'week'
    ? `${period.start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} – ${new Date(period.end.getTime() - DAY_MS).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`
    : period.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const isCurrentWeek = range === 'week' && offset === 0;

  return (
    <div className="ct-scroll h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1080px] flex-col gap-4 px-6 pb-10 pt-5">
        <SectionHeader
          eyebrow="Analyses locales"
          title="Où passe votre temps"
          description="Calculées sur cet appareil à partir de votre agenda, de vos tâches et de vos sessions de concentration. Rien n’est envoyé."
          actions={(
            <div className="flex items-center gap-2">
              <Segmented
                size="sm"
                value={range}
                onChange={(value) => { setRange(value); setOffset(0); }}
                options={[{ value: 'week', label: 'Semaine' }, { value: 'month', label: 'Mois' }]}
                label="Période"
              />
              <div className="flex items-center">
                <IconButton size="sm" label="Période précédente" onClick={() => setOffset(offset - 1)}><ChevronLeft size={14} /></IconButton>
                <span className="ct-num min-w-[128px] text-center text-[12.5px] text-fg-muted">{periodLabel}</span>
                <IconButton size="sm" label="Période suivante" onClick={() => setOffset(offset + 1)}><ChevronRight size={14} /></IconButton>
              </div>
            </div>
          )}
        />

        <div className="grid grid-cols-2 divide-line rounded-[10px] bg-surface shadow-ct-md md:grid-cols-4 md:divide-x">
          <Metric label="Temps planifié" value={formatMinutes(analytics.totalMinutes)} hint={`${analytics.eventCount} événement${analytics.eventCount > 1 ? 's' : ''}`} delta={isCurrentWeek ? review.deltas.scheduled : undefined} />
          <Metric label="Concentration" value={formatMinutes(analytics.focusMinutes)} hint={`${analytics.focusSessions} session${analytics.focusSessions > 1 ? 's' : ''}`} delta={isCurrentWeek ? review.deltas.focus : undefined} />
          <Metric label="Tâches terminées" value={analytics.completedTasks} delta={isCurrentWeek ? review.deltas.tasks : undefined} />
          <Metric
            label="Plus longue plage libre"
            value={analytics.longestFree ? formatMinutes(analytics.longestFree.minutes) : '—'}
            hint={`${analytics.deepWorkWindows} plage${analytics.deepWorkWindows > 1 ? 's' : ''} ≥ 90 min`}
          />
        </div>

        {isCurrentWeek && (review.observations.length > 0 || review.suggestions.length > 0) && (
          <section className="ct-rise grid gap-4 rounded-[10px] bg-surface p-4 shadow-ct-md md:grid-cols-2" aria-label="Revue de la semaine">
            <div>
              <h3 className="mb-2 text-[13px] font-semibold text-fg">Revue de la semaine</h3>
              <ul className="grid gap-1.5 text-[13px] leading-relaxed text-fg-muted">
                {review.observations.map(text => <li key={text} className="flex gap-2"><span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />{text}</li>)}
                {!review.observations.length && <li>Pas encore assez de données cette semaine.</li>}
              </ul>
            </div>
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-fg"><Lightbulb size={13} className="text-ember" /> Suggestions</h3>
              <ul className="grid gap-1.5 text-[13px] leading-relaxed text-fg-muted">
                {review.suggestions.map(text => <li key={text} className="flex gap-2"><span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ember" />{text}</li>)}
                {!review.suggestions.length && <li>Votre semaine est équilibrée.</li>}
              </ul>
              <div className="mt-3 flex gap-2">
                {onPlanTasks && <Button size="xs" variant="secondary" onClick={onPlanTasks}>Planifier mes tâches</Button>}
                {onStartFocus && <Button size="xs" variant="ghost" onClick={onStartFocus}>Lancer une session</Button>}
              </div>
            </div>
          </section>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Panel title="Par catégorie">
            <BarList
              items={analytics.byCategory}
              total={analytics.totalMinutes}
              colorFor={(key) => legend[key]?.color || 'var(--ct-fg-subtle)'}
              labelFor={(key) => legend[key]?.label || key || 'Sans catégorie'}
            />
          </Panel>
          <Panel title="Par jour">
            <WeekdayBars data={analytics.byWeekday} />
          </Panel>
          <Panel title="Par profil">
            <BarList
              items={analytics.byProfile}
              total={analytics.totalMinutes}
              colorFor={(key) => profileMap[key]?.color || 'var(--ct-fg-faint)'}
              labelFor={(key) => profileMap[key]?.label || 'Sans profil'}
            />
          </Panel>
          <Panel title="Rythme de la période">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[12.5px]">
              <div><dt className="text-fg-subtle">Jour le plus chargé</dt><dd className="mt-0.5 text-fg">{analytics.busiestDay ? `${analytics.busiestDay.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' })} · ${formatMinutes(analytics.busiestDay.minutes)}` : '—'}</dd></div>
              <div><dt className="text-fg-subtle">Enchaînements sans pause</dt><dd className="ct-num mt-0.5 text-fg">{analytics.backToBack}</dd></div>
              <div><dt className="text-fg-subtle">Trous de moins de 30 min</dt><dd className="ct-num mt-0.5 text-fg">{analytics.fragmentedGaps}</dd></div>
              <div><dt className="text-fg-subtle">Plus longue plage libre</dt><dd className="mt-0.5 text-fg">{analytics.longestFree ? `${analytics.longestFree.start.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })} ${analytics.longestFree.start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '—'}</dd></div>
            </dl>
          </Panel>
        </div>

        <Panel title="Heures occupées">
          <Heatmap heatmap={analytics.heatmap} />
        </Panel>
      </div>
    </div>
  );
}

export default memo(InsightsView);
