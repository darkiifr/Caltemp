import React, { useState } from 'react';
import { Home, Loader2, MapPin, Moon, Plus, Sun, SunMoon, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, Segmented, Switch } from '../ui/primitives';
import { TRAVEL_MODES } from '../../domain/travelSettings';
import { normalizeFocusSettings } from '../../domain/focus';

/*
 * "Organisation" settings: appearance mode, work hours, profiles, travel,
 * focus and the global quick-capture shortcut. Edits go through the modal's
 * `onChange(key, value)` so they preview live and save with the rest.
 */

const WEEKDAYS = [[1, 'L'], [2, 'M'], [3, 'M'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
const PROFILE_COLORS = ['#6e8efb', '#3ecf8e', '#f2994a', '#eb5757', '#bb6bd9', '#56ccf2', '#f2c94c'];

function Section({ title, description, children }) {
  return (
    <section className="grid gap-3 border-b border-line pb-6 last:border-0">
      <div>
        <h4 className="text-[13.5px] font-semibold text-fg">{title}</h4>
        {description && <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-subtle">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Row({ label, hint, children }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-[9px] bg-surface px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-[13px] text-fg">{label}</div>
        {hint && <div className="text-[12px] text-fg-subtle">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const inputClass = 'h-8 rounded-[7px] bg-surface-2 px-2.5 text-[13px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--ct-line)] focus:shadow-[inset_0_0_0_1px_var(--ct-ember-line)]';

function TimeField({ value, onChange, label }) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  return (
    <input
      aria-label={label}
      value={draft}
      inputMode="numeric"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const match = draft.trim().match(/^(\d{1,2})[:hH]?(\d{2})?$/);
        if (!match || Number(match[1]) > 23 || Number(match[2] || 0) > 59) { setDraft(value); return; }
        onChange(`${match[1].padStart(2, '0')}:${match[2] || '00'}`);
      }}
      className={cn(inputClass, 'ct-num w-[70px] text-center')}
    />
  );
}

export default function WorkspaceSettings({ settings, onChange, categoryLegend = {}, geocode }) {
  const workHours = settings.workHours || { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5] };
  const profiles = settings.profiles || [];
  const travel = settings.travel || {};
  const focus = normalizeFocusSettings(settings.focus);
  const [homeQuery, setHomeQuery] = useState(travel.home?.label || '');
  const [homeState, setHomeState] = useState('idle');

  const patchProfiles = (next) => onChange('profiles', next);
  const patchProfile = (id, patch) => patchProfiles(profiles.map(profile => (profile.id === id ? { ...profile, ...patch } : profile)));

  const locateHome = async () => {
    if (!homeQuery.trim() || !geocode) return;
    setHomeState('loading');
    const hit = await geocode(homeQuery.trim());
    if (!hit) { setHomeState('error'); return; }
    setHomeState('idle');
    onChange('travel', { ...travel, home: { lat: hit.lat, lng: hit.lng, label: homeQuery.trim() } });
  };

  return (
    <div className="grid gap-6">
      <Section title="Apparence" description="Le thème suit votre système, ou reste fixe.">
        <Row label="Thème">
          <Segmented
            size="sm"
            value={settings.themeMode || 'dark'}
            onChange={(value) => onChange('themeMode', value)}
            label="Thème"
            options={[
              { value: 'system', label: 'Système', icon: <SunMoon size={13} /> },
              { value: 'light', label: 'Clair', icon: <Sun size={13} /> },
              { value: 'dark', label: 'Sombre', icon: <Moon size={13} /> },
            ]}
          />
        </Row>
        <Row label="Animations" hint="« Réduites » remplace les mouvements par de simples fondus.">
          <Segmented
            size="sm"
            value={settings.reduceMotion || 'system'}
            onChange={(value) => onChange('reduceMotion', value)}
            label="Animations"
            options={[
              { value: 'system', label: 'Système' },
              { value: 'never', label: 'Complètes' },
              { value: 'always', label: 'Réduites' },
            ]}
          />
        </Row>
      </Section>

      <Section title="Heures de travail" description="Utilisées par la planification automatique, le briefing du jour et les analyses.">
        <Row label="Plage horaire">
          <div className="flex items-center gap-2 text-[12.5px] text-fg-subtle">
            <TimeField label="Début" value={workHours.start} onChange={(start) => onChange('workHours', { ...workHours, start })} />
            à
            <TimeField label="Fin" value={workHours.end} onChange={(end) => onChange('workHours', { ...workHours, end })} />
          </div>
        </Row>
        <Row label="Jours travaillés">
          <div className="flex gap-1">
            {WEEKDAYS.map(([day, label]) => {
              const active = workHours.days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={active}
                  aria-label={['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'][day]}
                  onClick={() => {
                    const days = active ? workHours.days.filter(item => item !== day) : [...workHours.days, day];
                    if (days.length) onChange('workHours', { ...workHours, days });
                  }}
                  className={cn('h-7 w-7 rounded-[7px] text-[12px] font-medium', active ? 'bg-ember text-ember-fg' : 'bg-surface-2 text-fg-subtle hover:text-fg')}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </Row>
        <Row label="Briefing du jour" hint="Résumé et départs affichés dans la vue Aujourd’hui.">
          <Switch checked={settings.dailyBriefing !== false} onChange={(value) => onChange('dailyBriefing', value)} label="Briefing du jour" />
        </Row>
      </Section>

      <Section title="Profils" description="Séparez travail et vie personnelle. Un événement appartient au profil choisi, sinon à celui de sa catégorie.">
        {profiles.map(profile => (
          <div key={profile.id} className="grid gap-2 rounded-[9px] bg-surface px-3.5 py-3">
            <div className="flex items-center gap-2">
              <div className="flex gap-1">
                {PROFILE_COLORS.map(color => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Couleur ${color}`}
                    aria-pressed={profile.color === color}
                    onClick={() => patchProfile(profile.id, { color })}
                    className={cn('h-4 w-4 rounded-[4px]', profile.color === color && 'ring-2 ring-[var(--ct-fg-muted)] ring-offset-1 ring-offset-[var(--ct-surface)]')}
                    style={{ background: color }}
                  />
                ))}
              </div>
              <input
                aria-label="Nom du profil"
                value={profile.label}
                onChange={(event) => patchProfile(profile.id, { label: event.target.value })}
                className={cn(inputClass, 'min-w-0 flex-1')}
              />
              <Button
                size="xs"
                variant="ghost"
                disabled={profiles.length <= 1}
                onClick={() => {
                  patchProfiles(profiles.filter(item => item.id !== profile.id));
                  if (settings.activeProfile === profile.id) onChange('activeProfile', 'all');
                }}
                aria-label={`Supprimer le profil ${profile.label}`}
              >
                <Trash2 size={13} />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(categoryLegend).map(([key, meta]) => {
                const active = profile.categories.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      // A category belongs to one profile at a time.
                      const next = profiles.map(item => {
                        if (item.id === profile.id) return { ...item, categories: active ? item.categories.filter(c => c !== key) : [...item.categories, key] };
                        return active ? item : { ...item, categories: item.categories.filter(c => c !== key) };
                      });
                      patchProfiles(next);
                    }}
                    className={cn('flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px]', active ? 'bg-pressed text-fg' : 'text-fg-subtle hover:bg-hover')}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => patchProfiles([...profiles, { id: `profile-${Date.now()}`, label: 'Nouveau profil', color: PROFILE_COLORS[profiles.length % PROFILE_COLORS.length], categories: [] }])}
          >
            <Plus size={13} /> Ajouter un profil
          </Button>
        </div>
      </Section>

      <Section title="Trajets" description="Caltemp estime le temps de trajet depuis votre domicile (distance à vol d’oiseau corrigée) et vous prévient quand partir. Aucune donnée n’est envoyée, sauf l’adresse que vous localisez vous-même.">
        <Row label="Rappels de départ">
          <Switch checked={travel.enabled !== false} onChange={(value) => onChange('travel', { ...travel, enabled: value })} label="Rappels de départ" />
        </Row>
        <Row label="Moyen de transport">
          <Segmented
            size="sm"
            value={travel.mode || 'transit'}
            onChange={(mode) => onChange('travel', { ...travel, mode })}
            label="Moyen de transport"
            options={Object.entries(TRAVEL_MODES).map(([value, mode]) => ({ value, label: mode.label }))}
          />
        </Row>
        <Row label="Marge avant le départ">
          <select
            aria-label="Marge avant le départ"
            value={travel.leadMinutes ?? 5}
            onChange={(event) => onChange('travel', { ...travel, leadMinutes: Number(event.target.value) })}
            className={inputClass}
          >
            {[0, 5, 10, 15, 20, 30].map(value => <option key={value} value={value}>{value} min</option>)}
          </select>
        </Row>
        <div className="grid gap-2 rounded-[9px] bg-surface px-3.5 py-3">
          <div className="flex items-center gap-2 text-[13px] text-fg"><Home size={13} className="text-fg-subtle" /> Domicile</div>
          <div className="flex gap-2">
            <input
              aria-label="Adresse du domicile"
              value={homeQuery}
              onChange={(event) => { setHomeQuery(event.target.value); setHomeState('idle'); }}
              onKeyDown={(event) => event.key === 'Enter' && locateHome()}
              placeholder="Adresse ou ville"
              className={cn(inputClass, 'min-w-0 flex-1')}
            />
            <Button size="sm" variant="secondary" onClick={locateHome} disabled={!homeQuery.trim() || homeState === 'loading'}>
              {homeState === 'loading' ? <Loader2 size={13} className="animate-spin" /> : <MapPin size={13} />} Localiser
            </Button>
            {travel.home && (
              <Button size="sm" variant="ghost" onClick={() => { onChange('travel', { ...travel, home: null }); setHomeQuery(''); }}>Oublier</Button>
            )}
          </div>
          <div className="text-[12px] text-fg-subtle">
            {homeState === 'error' && <span className="text-danger">Adresse introuvable. Essayez « rue, ville ».</span>}
            {homeState !== 'error' && (travel.home
              ? `Position enregistrée : ${travel.home.lat.toFixed(4)}, ${travel.home.lng.toFixed(4)}`
              : 'Sans domicile, seuls les temps de trajet saisis sur un événement sont utilisés.')}
          </div>
        </div>
      </Section>

      <Section title="Concentration" description="Durées des sessions Pomodoro et comportement pendant une session.">
        <Row label="Durées (travail / pause / grande pause)">
          <div className="flex items-center gap-1.5 text-[12px] text-fg-subtle">
            {[['workMinutes', 'Travail'], ['breakMinutes', 'Pause'], ['longBreakMinutes', 'Grande pause']].map(([key, label]) => (
              <input
                key={key}
                aria-label={`${label} (minutes)`}
                type="number"
                min="1"
                max="180"
                value={focus[key]}
                onChange={(event) => onChange('focus', { ...focus, [key]: Number(event.target.value) })}
                className={cn(inputClass, 'ct-num w-[58px] text-center')}
              />
            ))}
            min
          </div>
        </Row>
        <Row label="Grande pause tous les" hint="Nombre de cycles de travail">
          <input
            aria-label="Cycles avant une grande pause"
            type="number"
            min="1"
            max="12"
            value={focus.cyclesBeforeLongBreak}
            onChange={(event) => onChange('focus', { ...focus, cyclesBeforeLongBreak: Number(event.target.value) })}
            className={cn(inputClass, 'ct-num w-[58px] text-center')}
          />
        </Row>
        <Row label="Mettre les rappels en sourdine" hint="Pendant le travail ; les départs restent annoncés.">
          <Switch checked={focus.silenceNotifications} onChange={(value) => onChange('focus', { ...focus, silenceNotifications: value })} label="Rappels en sourdine" />
        </Row>
      </Section>

      <Section title="Capture rapide" description="Raccourci global qui ouvre une petite fenêtre de saisie, même quand Caltemp est en arrière-plan.">
        <Row label="Raccourci" hint="Format : CommandOrControl+Shift+Space, Alt+Space…">
          <input
            aria-label="Raccourci de capture rapide"
            defaultValue={settings.quickCaptureShortcut || 'CommandOrControl+Shift+Space'}
            onBlur={(event) => onChange('quickCaptureShortcut', event.target.value.trim())}
            className={cn(inputClass, 'w-[250px] font-mono text-[12px]')}
          />
        </Row>
      </Section>
    </div>
  );
}
