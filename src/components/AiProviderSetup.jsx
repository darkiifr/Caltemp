import React, { useEffect, useState } from 'react';
import { Check, HardDrive, KeyRound, Loader2, LogIn, Plug, Sparkles, TerminalSquare } from 'lucide-react';
import {
  ACP_AGENT_PRESETS,
  ACP_IDLE_TIMEOUT_CHOICES,
  formatCommandLine,
  getAcpPreset,
  normalizeAiProviderSettings,
  resolveAcpLaunch,
  splitCommandLine,
} from '../domain/aiProviderSettings';

function envToText(env = {}) {
  return Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n');
}

function textToEnv(text = '') {
  const env = {};
  for (const line of text.split('\n')) {
    const index = line.indexOf('=');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) env[key] = line.slice(index + 1).trim();
  }
  return env;
}

function ChoiceCard({ selected, onClick, icon: Icon, title, description }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 items-start gap-3 rounded-xl border p-4 text-left transition-colors ${selected ? 'border-blue-400/40 bg-blue-500/[0.07]' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}`}
    >
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-blue-300 bg-blue-500 text-white' : 'border-white/25'}`}>
        {selected && <Check className="h-3 w-3" />}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-sm font-medium text-white"><Icon className="h-4 w-4" />{title}</span>
        <span className="mt-1 block text-xs leading-5 text-white/50">{description}</span>
      </span>
    </button>
  );
}

/**
 * Chooses Dexter's engine: the local llama.cpp model (rendered by
 * `localSetup`) or an ACP agent using the user's own AI subscription.
 * `aiProvider` is settings.aiProvider; `onChange(next)` stores it.
 */
export default function AiProviderSetup({ aiProvider, onChange, localSetup = null, compact = false }) {
  const provider = normalizeAiProviderSettings(aiProvider);
  const launch = resolveAcpLaunch(provider);
  const preset = getAcpPreset(provider.acp.agentId);
  const isCustom = provider.acp.agentId === 'custom';

  const [commandText, setCommandText] = useState(() => formatCommandLine(launch.command, launch.args));
  const [envText, setEnvText] = useState(() => envToText(provider.acp.env));
  const [showAdvanced, setShowAdvanced] = useState(Boolean(provider.acp.command) || isCustom);
  const [commandLookup, setCommandLookup] = useState(null);
  const [test, setTest] = useState({ state: 'idle' });
  const [authMethods, setAuthMethods] = useState([]);
  const [loginBusy, setLoginBusy] = useState('');

  const launchKey = `${launch.command}\u0000${launch.args.join('\u0000')}`;
  useEffect(() => {
    setCommandText(formatCommandLine(launch.command, launch.args));
    setTest({ state: 'idle' });
    setAuthMethods([]);
    // Only when the agent changes, not on every keystroke in the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.acp.agentId]);

  useEffect(() => {
    if (provider.kind !== 'acp' || !launch.command) {
      setCommandLookup(null);
      return undefined;
    }
    let cancelled = false;
    import('../services/acpAgent')
      .then(({ findAgentCommand }) => findAgentCommand(launch.command))
      .then((result) => { if (!cancelled) setCommandLookup(result); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [provider.kind, launch.command, launchKey]);

  const update = (patch) => onChange?.(normalizeAiProviderSettings({ ...provider, ...patch, acp: { ...provider.acp, ...(patch.acp || {}) } }));

  const selectAgent = (agentId) => {
    update({ acp: { agentId, command: '', args: [] } });
    setShowAdvanced(agentId === 'custom');
  };

  const commitCommand = () => {
    const [command = '', ...args] = splitCommandLine(commandText);
    const presetLine = formatCommandLine(preset.command, preset.args);
    if (!isCustom && formatCommandLine(command, args) === presetLine) {
      update({ acp: { command: '', args: [] } });
    } else {
      update({ acp: { command, args } });
    }
  };

  const runTest = async () => {
    setTest({ state: 'running' });
    setAuthMethods([]);
    try {
      const { testAcpAgent } = await import('../services/acpAgent');
      const info = await testAcpAgent(provider);
      setTest({ state: 'ok', message: `Connecté à ${info.name}${info.version ? ` ${info.version}` : ''}. Dexter utilisera votre abonnement.` });
    } catch (error) {
      if (error?.name === 'AcpAuthRequiredError') {
        setAuthMethods(error.authMethods || []);
        setTest({ state: 'auth', message: 'L’agent fonctionne mais vous n’êtes pas connecté. Choisissez une méthode de connexion :' });
      } else {
        setTest({ state: 'error', message: String(error?.message || error) });
      }
    }
  };

  const login = async (method) => {
    setLoginBusy(method.id);
    try {
      const { loginAcpAgent } = await import('../services/acpAgent');
      await loginAcpAgent(provider, method);
      setLoginBusy('');
      await runTest();
    } catch (error) {
      setTest({ state: 'auth', message: String(error?.message || error) });
    } finally {
      setLoginBusy('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <ChoiceCard
          selected={provider.kind === 'local'}
          onClick={() => update({ kind: 'local' })}
          icon={HardDrive}
          title="Modèle local"
          description="Gratuit et hors ligne, sur cet ordinateur. Rien ne quitte la machine."
        />
        <ChoiceCard
          selected={provider.kind === 'acp'}
          onClick={() => update({ kind: 'acp' })}
          icon={Sparkles}
          title="Mon abonnement IA"
          description="Claude, ChatGPT (Codex) ou Gemini via leur agent officiel (protocole ACP). Plus intelligent, utilise votre abonnement."
        />
      </div>

      {provider.kind === 'local' && localSetup}

      {provider.kind === 'acp' && (
        <div className="space-y-4">
          {!compact && (
            <p className="text-sm leading-6 text-white/55">
              Caltemp ne revend aucun accès : il pilote l’agent déjà connecté à votre compte, comme T3 Code ou Zed.
              Vos messages à Dexter et les informations d’agenda utiles à la réponse sont envoyés au fournisseur de l’agent
              (Anthropic, OpenAI, Google…) selon les conditions de votre abonnement. Les outils de l’agent (fichiers, terminal) restent bloqués.
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {ACP_AGENT_PRESETS.map(item => {
              const selected = item.id === provider.acp.agentId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectAgent(item.id)}
                  className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${selected ? 'border-blue-400/40 bg-blue-500/[0.07]' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}`}
                >
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-blue-300 bg-blue-500 text-white' : 'border-white/25'}`}>
                    {selected && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-white">{item.label}</span>
                    <span className="block text-xs text-white/45">{item.subscription}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs leading-5 text-white/55">
            <div className="flex items-start gap-2">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/40" />
              <span>{preset.loginHint}</span>
            </div>
            {commandLookup && !commandLookup.found && launch.command && (
              <div className="mt-2 flex items-start gap-2 text-amber-100/80">
                <TerminalSquare className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  « {launch.command} » est introuvable sur cet ordinateur.
                  {launch.command === 'npx' ? ' Installez Node.js (version 20 ou plus récente), puis relancez Caltemp.' : ' Vérifiez la commande ou indiquez son chemin complet.'}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={runTest}
              disabled={test.state === 'running' || !launch.command}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40"
            >
              {test.state === 'running' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
              {test.state === 'running' ? 'Connexion à l’agent…' : 'Tester la connexion'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdvanced(value => !value)}
              className="inline-flex h-10 items-center rounded-lg px-3 text-sm text-white/60 hover:bg-white/10 hover:text-white"
            >
              {showAdvanced ? 'Masquer les options avancées' : 'Options avancées'}
            </button>
          </div>
          {test.state === 'running' && (
            <p className="text-[11px] text-white/40">Le premier lancement télécharge l’adaptateur de l’agent : cela peut prendre une minute.</p>
          )}

          {test.message && (
            <div className={`rounded-xl border p-3 text-xs leading-5 whitespace-pre-wrap ${test.state === 'ok' ? 'border-emerald-400/20 bg-emerald-500/[0.06] text-emerald-100' : test.state === 'auth' ? 'border-amber-400/20 bg-amber-500/[0.06] text-amber-50' : 'border-red-400/20 bg-red-500/[0.06] text-red-100'}`}>
              {test.message}
              {authMethods.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {authMethods.map(method => (
                    <button
                      key={method.id}
                      type="button"
                      onClick={() => login(method)}
                      disabled={Boolean(loginBusy)}
                      title={method.description || ''}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-40"
                    >
                      {loginBusy === method.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                      {method.name || method.id}
                    </button>
                  ))}
                </div>
              )}
              {loginBusy && (
                <p className="mt-2 text-white/55">Terminez la connexion dans la page qui vient de s’ouvrir, puis revenez ici.</p>
              )}
            </div>
          )}

          {showAdvanced && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <label className="block">
                <span className="text-sm font-medium text-white">Commande de l’agent</span>
                <span className="mt-0.5 block text-xs text-white/45">Lancée telle quelle, sans shell. Exemple : <code className="text-white/70">claude-agent-acp</code> ou <code className="text-white/70">opencode acp</code>.</span>
                <input
                  type="text"
                  spellCheck={false}
                  value={commandText}
                  onChange={(event) => setCommandText(event.target.value)}
                  onBlur={commitCommand}
                  placeholder="npx -y mon-agent-acp"
                  className="mt-2 h-10 w-full rounded-lg border border-white/10 bg-[#181818] px-3 font-mono text-xs text-white"
                />
              </label>
              <label className="block">
                <span className="text-sm font-medium text-white">Variables d’environnement</span>
                <span className="mt-0.5 block text-xs text-white/45">Une par ligne, NOM=valeur (par exemple CLAUDE_CONFIG_DIR ou CODEX_HOME pour un autre compte).</span>
                <textarea
                  rows={3}
                  spellCheck={false}
                  value={envText}
                  onChange={(event) => setEnvText(event.target.value)}
                  onBlur={() => update({ acp: { env: textToEnv(envText) } })}
                  className="mt-2 w-full rounded-lg border border-white/10 bg-[#181818] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="block">
                <span className="text-sm font-medium text-white">Arrêter l’agent après</span>
                <select
                  className="mt-2 h-10 w-full rounded-lg border border-white/10 bg-[#181818] px-3 text-sm text-white"
                  value={provider.acp.idleTimeoutMinutes}
                  onChange={(event) => update({ acp: { idleTimeoutMinutes: Number(event.target.value) } })}
                >
                  {ACP_IDLE_TIMEOUT_CHOICES.map(minutes => (
                    <option key={minutes} value={minutes}>{minutes} min d’inactivité</option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
