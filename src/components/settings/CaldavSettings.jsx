import React, { useState } from 'react';
import { AlertCircle, Check, CloudCog, Loader2, Lock, RefreshCw, Server, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge, Button, EmptyState, Switch } from '../ui/primitives';

/*
 * CalDAV accounts (Nextcloud, iCloud, Fastmail, Radicale, Baïkal, Synology…).
 * Accounts are applied immediately (not through the settings form): the
 * password goes to the system keychain, and a first sync runs right away.
 */

const inputClass = 'h-8 w-full rounded-[7px] bg-surface-2 px-2.5 text-[13px] text-fg outline-none shadow-[inset_0_0_0_1px_var(--ct-line)] focus:shadow-[inset_0_0_0_1px_var(--ct-ember-line)] placeholder:text-fg-faint';

const PRESETS = [
  { label: 'Nextcloud', url: 'https://cloud.exemple.fr/remote.php/dav' },
  { label: 'iCloud', url: 'https://caldav.icloud.com' },
  { label: 'Fastmail', url: 'https://caldav.fastmail.com/dav/' },
];

function formatSync(account) {
  if (account.status === 'error') return account.lastError || 'Erreur de synchronisation';
  if (!account.lastSyncAt) return 'Jamais synchronisé';
  return `Synchronisé ${new Date(account.lastSyncAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
}

function AddAccount({ fetcher, profiles, onAdd, onCancel }) {
  const [form, setForm] = useState({ serverUrl: '', username: '', password: '' });
  const [step, setStep] = useState('credentials');
  const [calendars, setCalendars] = useState([]);
  const [selected, setSelected] = useState('');
  const [options, setOptions] = useState({ defaultTarget: false, profile: '' });
  const [error, setError] = useState('');

  const discover = async () => {
    setError('');
    setStep('discovering');
    try {
      const { discoverCalendars } = await import('../../services/caldav');
      const found = await discoverCalendars({ ...form, fetcher });
      if (!found.length) throw new Error('Aucun agenda trouvé sur ce compte.');
      setCalendars(found);
      setSelected(found.find(calendar => !calendar.readOnly)?.url || found[0].url);
      setStep('pick');
    } catch (discoverError) {
      setError(discoverError.message || String(discoverError));
      setStep('credentials');
    }
  };

  const confirm = async () => {
    const calendar = calendars.find(item => item.url === selected);
    if (!calendar) return;
    setStep('saving');
    try {
      await onAdd({
        label: calendar.name || 'Agenda CalDAV',
        serverUrl: form.serverUrl,
        username: form.username,
        calendarUrl: calendar.url,
        calendarName: calendar.name,
        color: calendar.color || '#6e8efb',
        readOnly: calendar.readOnly,
        defaultTarget: options.defaultTarget && !calendar.readOnly,
        profile: options.profile || null,
        ctag: null,
      }, form.password);
    } catch (saveError) {
      setError(saveError.message || String(saveError));
      setStep('pick');
    }
  };

  return (
    <div className="ct-rise grid gap-3 rounded-[10px] bg-surface p-4 shadow-ct-md">
      {step === 'credentials' || step === 'discovering' ? (
        <>
          <div className="grid gap-2">
            <label className="grid gap-1 text-[12px] text-fg-muted">
              Adresse du serveur
              <input className={inputClass} value={form.serverUrl} onChange={(event) => setForm({ ...form, serverUrl: event.target.value })} placeholder="https://cloud.exemple.fr/remote.php/dav" autoFocus />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map(preset => (
                <button key={preset.label} type="button" onClick={() => setForm({ ...form, serverUrl: preset.url })} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[11.5px] text-fg-subtle hover:text-fg">
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-[12px] text-fg-muted">
                Identifiant
                <input className={inputClass} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} autoComplete="username" />
              </label>
              <label className="grid gap-1 text-[12px] text-fg-muted">
                Mot de passe d’application
                <input className={inputClass} type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} autoComplete="current-password" />
              </label>
            </div>
            <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-fg-subtle">
              <Lock size={12} className="mt-0.5 shrink-0" />
              Le mot de passe est rangé dans le trousseau du système (Keychain, Gestionnaire d’identification Windows, Secret Service), jamais dans vos fichiers Caltemp.
            </p>
          </div>
          {error && <p className="flex items-start gap-1.5 text-[12.5px] text-danger"><AlertCircle size={13} className="mt-0.5 shrink-0" />{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onCancel}>Annuler</Button>
            <Button size="sm" variant="primary" disabled={!form.serverUrl || !form.username || !form.password || step === 'discovering'} onClick={discover}>
              {step === 'discovering' ? <Loader2 size={13} className="animate-spin" /> : <Server size={13} />} Rechercher les agendas
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="text-[13px] font-semibold text-fg">Choisissez l’agenda à synchroniser</div>
          <div className="grid gap-1" role="radiogroup" aria-label="Agendas disponibles">
            {calendars.map(calendar => (
              <button
                key={calendar.url}
                type="button"
                role="radio"
                aria-checked={selected === calendar.url}
                onClick={() => setSelected(calendar.url)}
                className={cn('flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px]', selected === calendar.url ? 'bg-pressed text-fg' : 'text-fg-muted hover:bg-hover')}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: calendar.color || 'var(--ct-fg-subtle)' }} />
                <span className="flex-1 truncate">{calendar.name || calendar.url}</span>
                {calendar.readOnly && <Badge>Lecture seule</Badge>}
                {selected === calendar.url && <Check size={13} className="text-ember" />}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[12.5px] text-fg-muted">
            <label className="flex items-center gap-2">
              <Switch checked={options.defaultTarget} onChange={(value) => setOptions({ ...options, defaultTarget: value })} label="Agenda par défaut" />
              Créer les nouveaux événements ici
            </label>
            {profiles.length > 0 && (
              <label className="flex items-center gap-2">
                Profil
                <select className={cn(inputClass, 'w-auto')} value={options.profile} onChange={(event) => setOptions({ ...options, profile: event.target.value })}>
                  <option value="">Aucun</option>
                  {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
                </select>
              </label>
            )}
          </div>
          {error && <p className="text-[12.5px] text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setStep('credentials')}>Retour</Button>
            <Button size="sm" variant="primary" disabled={!selected || step === 'saving'} onClick={confirm}>
              {step === 'saving' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Ajouter et synchroniser
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export default function CaldavSettings({ accounts = [], profiles = [], fetcher, onAdd, onUpdate, onRemove, onSync }) {
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(null);

  return (
    <div className="grid gap-4">
      <div>
        <h4 className="text-[13.5px] font-semibold text-fg">Agendas CalDAV</h4>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-subtle">
          Synchronisation dans les deux sens avec Nextcloud, iCloud, Fastmail, Radicale, Baïkal… Vos modifications sont envoyées au serveur ; celles faites ailleurs reviennent dans Caltemp. Hors ligne, tout reste utilisable et se synchronise au retour du réseau.
        </p>
      </div>

      {accounts.length === 0 && !adding && (
        <EmptyState icon={<CloudCog size={22} />} title="Aucun compte" description="Ajoutez un compte pour retrouver vos agendas sur tous vos appareils." action={<Button size="sm" variant="primary" onClick={() => setAdding(true)}>Ajouter un compte</Button>} />
      )}

      {accounts.map(account => (
        <div key={account.id} className="grid gap-2 rounded-[10px] bg-surface px-3.5 py-3">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: account.color }} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13.5px] font-medium text-fg">
                <span className="truncate">{account.label}</span>
                {account.readOnly && <Badge>Lecture seule</Badge>}
                {account.defaultTarget && <Badge tone="ember">Par défaut</Badge>}
              </div>
              <div className={cn('truncate text-[12px]', account.status === 'error' ? 'text-danger' : 'text-fg-subtle')}>
                {account.username} · {formatSync(account)}
              </div>
            </div>
            <Switch checked={account.enabled} onChange={(value) => onUpdate(account.id, { enabled: value })} label={`Activer ${account.label}`} />
            <Button
              size="xs"
              variant="secondary"
              disabled={!account.enabled || syncing === account.id}
              onClick={async () => {
                setSyncing(account.id);
                try { await onSync(account.id); } finally { setSyncing(null); }
              }}
            >
              <RefreshCw size={12} className={syncing === account.id ? 'animate-spin' : ''} /> Synchroniser
            </Button>
            <Button size="xs" variant="ghost" aria-label={`Retirer ${account.label}`} onClick={() => setConfirmRemove(account.id)}><Trash2 size={13} /></Button>
          </div>
          <div className="flex flex-wrap items-center gap-4 pl-5 text-[12px] text-fg-muted">
            {!account.readOnly && (
              <label className="flex items-center gap-2">
                <Switch checked={account.defaultTarget} onChange={(value) => onUpdate(account.id, { defaultTarget: value })} label="Agenda par défaut" />
                Nouveaux événements ici
              </label>
            )}
            <label className="flex items-center gap-2">
              Toutes les
              <select
                className={cn(inputClass, 'h-7 w-auto')}
                value={account.syncIntervalMinutes}
                onChange={(event) => onUpdate(account.id, { syncIntervalMinutes: Number(event.target.value) })}
              >
                {[5, 15, 30, 60, 180].map(value => <option key={value} value={value}>{value < 60 ? `${value} min` : `${value / 60} h`}</option>)}
              </select>
            </label>
          </div>
          {confirmRemove === account.id && (
            <div className="ct-fade flex flex-wrap items-center gap-2 rounded-[8px] bg-surface-2 px-3 py-2 text-[12.5px] text-fg-muted">
              <span className="flex-1">Retirer ce compte ? Rien n’est supprimé sur le serveur.</span>
              <Button size="xs" variant="ghost" onClick={() => setConfirmRemove(null)}>Annuler</Button>
              <Button size="xs" variant="secondary" onClick={() => { onRemove(account.id, { keepEvents: true }); setConfirmRemove(null); }}>Garder les événements en local</Button>
              <Button size="xs" variant="danger" onClick={() => { onRemove(account.id, { keepEvents: false }); setConfirmRemove(null); }}>Retirer avec ses événements</Button>
            </div>
          )}
        </div>
      ))}

      {adding ? (
        <AddAccount
          fetcher={fetcher}
          profiles={profiles}
          onCancel={() => setAdding(false)}
          onAdd={async (account, password) => {
            await onAdd(account, password);
            setAdding(false);
          }}
        />
      ) : accounts.length > 0 && (
        <div><Button size="sm" variant="ghost" onClick={() => setAdding(true)}>Ajouter un compte</Button></div>
      )}
    </div>
  );
}
