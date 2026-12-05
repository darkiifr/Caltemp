import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Bell, CalendarPlus, Check, Clock3, Link as LinkIcon, RefreshCw, X } from 'lucide-react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import CustomSelect from './CustomSelect';
import { isValidIcsUrl } from '../domain/icsImport';
import { DEFAULT_ICS_REFRESH_MINUTES } from '../domain/icsSources';

gsap.registerPlugin(useGSAP);

const DEFAULT_REFRESH_MINUTES = DEFAULT_ICS_REFRESH_MINUTES;

export function deriveIcsAssistantState({ label = '', url = '' } = {}) {
  const normalizedUrl = url.trim();
  const trimmedLabel = label.trim();

  if (!normalizedUrl) {
    return {
      canAdd: false,
      error: '',
      normalizedUrl,
      suggestedLabel: '',
      finalLabel: trimmedLabel,
    };
  }

  if (!isValidIcsUrl(normalizedUrl)) {
    return {
      canAdd: false,
      error: 'Seules les URL ICS en HTTPS sont acceptées.',
      normalizedUrl,
      suggestedLabel: '',
      finalLabel: trimmedLabel,
    };
  }

  const parsed = new URL(normalizedUrl);
  const suggestedLabel = parsed.hostname.replace(/^www\./, '');
  const finalLabel = trimmedLabel || suggestedLabel;

  return {
    canAdd: Boolean(finalLabel),
    error: '',
    normalizedUrl,
    suggestedLabel,
    finalLabel,
  };
}

export default function IcsAssistantPanel({
  categoryOptions = [],
  onAddAndSyncSource,
  onAddSource,
  onSyncSource,
  disabled = false,
}) {
  const containerRef = useRef(null);
  const shouldReduceMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState({
    label: '',
    url: '',
    defaultCategory: categoryOptions[0]?.value || 'perso',
    defaultReminder: false,
    refreshMinutes: DEFAULT_REFRESH_MINUTES,
  });
  const [status, setStatus] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const derived = useMemo(() => deriveIcsAssistantState(draft), [draft]);

  useGSAP(() => {
    if (shouldReduceMotion || !isOpen) return;
    gsap.from('.ics-modal-step', {
      opacity: 0,
      y: 8,
      duration: 0.28,
      stagger: 0.04,
      ease: 'power2.out',
    });
  }, { scope: containerRef, dependencies: [isOpen, shouldReduceMotion] });

  const updateDraft = (changes) => {
    setStatus('');
    setDraft(prev => ({ ...prev, ...changes }));
  };

  const handleAdd = async () => {
    if (!derived.canAdd || disabled || isSubmitting) return;
    setIsSubmitting(true);
    setStatus('Ajout de la source et actualisation en cours...');
    const source = {
      id: `custom-${Date.now()}`,
      label: derived.finalLabel,
      type: 'url',
      url: derived.normalizedUrl,
      enabled: true,
      defaultCategory: draft.defaultCategory,
      defaultReminder: Boolean(draft.defaultReminder),
      refreshMinutes: Number(draft.refreshMinutes) || DEFAULT_REFRESH_MINUTES,
    };
    try {
      const syncResult = onAddAndSyncSource
        ? await onAddAndSyncSource(source)
        : await (async () => {
          const createdId = await onAddSource?.(source);
          const sourceWithId = { ...source, id: createdId || source.id };
          return onSyncSource?.(sourceWithId.id, sourceWithId);
        })();
      if (syncResult?.duplicate) {
        setStatus(`Cette URL existe déjà dans « ${syncResult.source?.label || 'Sources ICS'} ».`);
        return;
      }
      if (syncResult?.error) {
        throw syncResult.error;
      }
      setStatus(syncResult?.source?.lastSyncMessage
        ? `Source ajoutée. ${syncResult.source.lastSyncMessage}.`
        : 'Source ajoutée et actualisation lancée.');
      setDraft(prev => ({
        ...prev,
        label: '',
        url: '',
      }));
    } catch (error) {
      setStatus(`Impossible d’actualiser cette URL : ${error.message || error}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section ref={containerRef} className="flex justify-center">
      <motion.button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={disabled}
        className="group flex w-full max-w-lg items-center justify-between gap-5 rounded-lg border border-line bg-panel px-5 py-4 text-left transition-colors hover:border-line-strong hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
        aria-label="Ajouter une URL de calendrier"
        initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <span className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-fg">
            <CalendarPlus size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-fg">Ajouter une URL de calendrier</span>
            <span className="mt-0.5 block text-xs leading-5 text-fg-subtle">
              Source ICS synchronisée automatiquement.
            </span>
          </span>
        </span>
        <span className="hidden shrink-0 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-fg-muted group-hover:text-fg sm:inline-flex">
          Ouvrir
        </span>
      </motion.button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="fixed inset-0 z-[80] flex items-center justify-center ct-scrim p-4 "
            initial={shouldReduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0 }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setIsOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Ajouter une URL de calendrier"
              className="relative max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-lg border border-line bg-panel shadow-2xl shadow-black/45"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 14, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: 10, scale: 0.99 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
            >
              <div className="flex items-start justify-between gap-6 border-b border-line px-8 py-6">
                <div className="flex min-w-0 items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-fg">
                    <CalendarPlus size={20} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-fg">Ajouter une URL de calendrier</h3>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-fg-muted">
                      Collez une URL ICS, choisissez les réglages, puis lancez la première synchronisation.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-md p-2 text-fg-subtle transition-colors hover:bg-hover hover:text-fg"
                  aria-label="Fermer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="max-h-[calc(92vh-106px)] overflow-y-auto p-8 custom-scrollbar">
                <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
                  <div className="ics-modal-step min-w-0 space-y-6">
                    <fieldset className="space-y-5 rounded-lg border border-line bg-canvas p-5">
                      <legend className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-fg-muted">
                        <LinkIcon size={14} />
                        Adresse
                      </legend>
                      <label className="block space-y-2">
                        <span className="text-xs font-medium text-fg-muted">URL du calendrier</span>
                        <div className="flex items-center gap-3 rounded-md border border-line bg-canvas px-4 py-3 focus-within:border-line-strong">
                          <LinkIcon size={15} className="shrink-0 text-fg-subtle" />
                          <input
                            value={draft.url}
                            onChange={(event) => updateDraft({ url: event.target.value })}
                            placeholder="https://.../calendrier.ics"
                            aria-label="URL du calendrier"
                            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-faint"
                          />
                        </div>
                      </label>

                      <label className="block space-y-2">
                        <span className="text-xs font-medium text-fg-muted">Nom affiché</span>
                        <input
                          value={draft.label}
                          onChange={(event) => updateDraft({ label: event.target.value })}
                          placeholder={derived.suggestedLabel || 'Coupe du Monde 2026'}
                          aria-label="Nom affiché"
                          className="w-full rounded-md border border-line bg-canvas px-4 py-3 text-sm text-fg outline-none placeholder:text-fg-faint focus:border-line-strong"
                        />
                      </label>
                    </fieldset>

                    <AnimatePresence mode="popLayout">
                      {(derived.error || status || derived.canAdd) && (
                        <motion.div
                          key={derived.error || status || derived.normalizedUrl}
                          layout
                          initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={shouldReduceMotion ? undefined : { opacity: 0, y: -6 }}
                          className={`rounded-md border px-4 py-3 text-xs ${
                            derived.error || status.startsWith('Impossible')
                              ? 'border-danger/40 bg-danger/10 text-danger'
                              : status
                                ? 'border-success/40 bg-success/10 text-success'
                                : 'border-line bg-surface-2 text-fg-muted'
                          }`}
                        >
                          {derived.error || status || `Prêt à ajouter ${derived.finalLabel}.`}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="ics-modal-step grid gap-6">
                    <fieldset className="space-y-5 rounded-lg border border-line bg-canvas p-5">
                      <legend className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-fg-muted">
                        <Clock3 size={14} />
                        Réglages
                      </legend>
                      <label className="block space-y-2">
                        <span className="text-xs font-medium text-fg-muted">Catégorie</span>
                        <CustomSelect
                          value={draft.defaultCategory}
                          onChange={(value) => updateDraft({ defaultCategory: value })}
                          options={categoryOptions}
                          ariaLabel="Catégorie par défaut"
                        />
                      </label>

                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-fg-muted">
                          <Clock3 size={13} />
                          Fréquence
                        </div>
                        <div className="grid grid-cols-4 gap-3">
                          {[1, 5, 15, 60].map((minutes) => {
                            const active = Number(draft.refreshMinutes) === minutes;
                            return (
                              <button
                                key={minutes}
                                type="button"
                                onClick={() => updateDraft({ refreshMinutes: minutes })}
                                className={`rounded-md border px-4 py-3 text-sm font-semibold transition-colors ${
                                  active
                                    ? 'border-line-strong bg-surface-3 text-fg'
                                    : 'border-line bg-canvas text-fg-muted hover:bg-hover hover:text-fg'
                                }`}
                                aria-pressed={active}
                              >
                                {minutes} min
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => updateDraft({ defaultReminder: !draft.defaultReminder })}
                        disabled={isSubmitting}
                        className={`flex items-center justify-between gap-4 rounded-md border px-4 py-3 text-left transition-colors ${
                          draft.defaultReminder
                            ? 'border-success/40 bg-success/10 text-fg'
                            : 'border-line bg-canvas text-fg-muted hover:bg-hover hover:text-fg'
                        }`}
                        aria-pressed={draft.defaultReminder}
                      >
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Bell size={15} />
                          Alertes automatiques
                        </span>
                        <span className={`h-5 w-9 rounded-full p-0.5 transition-colors ${draft.defaultReminder ? 'bg-success/20' : 'bg-surface-3'}`}>
                          <span className={`block h-4 w-4 rounded-full bg-[#fff] transition-transform ${draft.defaultReminder ? 'translate-x-4' : ''}`} />
                        </span>
                      </button>
                    </fieldset>

                    <button
                      type="button"
                      onClick={handleAdd}
                      disabled={!derived.canAdd || disabled || isSubmitting}
                      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-ember px-5 text-sm font-semibold text-ember-fg transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:bg-surface-3 disabled:text-fg-subtle"
                    >
                      {isSubmitting ? (
                        <RefreshCw size={16} className="animate-spin" />
                      ) : status && status.startsWith('Source ajoutée') ? (
                        <Check size={16} />
                      ) : (
                        <CalendarPlus size={16} />
                      )}
                      {isSubmitting ? 'Actualisation...' : 'Ajouter et actualiser'}
                      {!isSubmitting && !status && <RefreshCw size={14} className="opacity-70" />}
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
