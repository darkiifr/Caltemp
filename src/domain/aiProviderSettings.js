// Which engine runs Dexter (settings.aiProvider):
// - `local`: the llama.cpp model downloaded by Caltemp (default);
// - `acp`: a coding agent the user is already signed in to (Claude Code,
//   Codex, Gemini CLI…), driven through the Agent Client Protocol, so Dexter
//   uses the user's own AI subscription. Same idea as T3 Code's providers.

export const AI_PROVIDER_KINDS = ['local', 'acp'];

/**
 * Known ACP agents. `npx -y` fetches the adapter on first use (Node.js is the
 * only prerequisite); the agent then reuses the login of the matching CLI.
 */
export const ACP_AGENT_PRESETS = [
  {
    id: 'claude',
    label: 'Claude',
    subscription: 'Claude Pro / Max (Claude Code)',
    command: 'npx',
    args: ['-y', '@agentclientprotocol/claude-agent-acp@latest'],
    loginHint: 'Connectez-vous une fois avec Claude Code (`claude`, puis /login) ou avec le bouton de connexion ci-dessous.',
  },
  {
    id: 'codex',
    label: 'Codex',
    subscription: 'ChatGPT Plus / Pro (Codex)',
    command: 'npx',
    args: ['-y', '@zed-industries/codex-acp@latest'],
    loginHint: 'Connectez-vous avec votre compte ChatGPT via le bouton de connexion, ou lancez `codex login` dans un terminal.',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    subscription: 'Compte Google (Gemini CLI)',
    command: 'npx',
    args: ['-y', '@google/gemini-cli@latest', '--acp'],
    loginHint: 'Lancez `gemini` une fois dans un terminal pour vous connecter avec Google.',
  },
  {
    id: 'custom',
    label: 'Autre agent ACP',
    subscription: 'Toute commande compatible ACP',
    command: '',
    args: [],
    loginHint: 'Indiquez la commande qui lance l’agent en mode ACP (stdio).',
  },
];

export const ACP_IDLE_TIMEOUT_CHOICES = [2, 5, 10, 30];

export const DEFAULT_AI_PROVIDER_SETTINGS = Object.freeze({
  kind: 'local',
  acp: Object.freeze({
    agentId: 'claude',
    command: '',
    args: [],
    env: {},
    idleTimeoutMinutes: 10,
  }),
});

export function getAcpPreset(agentId) {
  return ACP_AGENT_PRESETS.find(preset => preset.id === agentId) || ACP_AGENT_PRESETS[0];
}

/** Splits a command line typed by the user (quotes supported, no shell expansion). */
export function splitCommandLine(text = '') {
  const parts = [];
  let current = '';
  let quote = null;
  let started = false;
  for (const char of String(text)) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started || current) parts.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started || current) parts.push(current);
  return parts;
}

export function formatCommandLine(command = '', args = []) {
  return [command, ...args]
    .filter(part => part !== undefined && part !== null)
    .map(part => (/[\s"']/.test(part) || part === '' ? `"${String(part).replace(/"/g, '')}"` : part))
    .join(' ')
    .trim();
}

function normalizeEnv(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, val]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof val === 'string')
      .slice(0, 30),
  );
}

export function normalizeAiProviderSettings(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const acp = source.acp && typeof source.acp === 'object' ? source.acp : {};
  const agentId = ACP_AGENT_PRESETS.some(preset => preset.id === acp.agentId)
    ? acp.agentId
    : DEFAULT_AI_PROVIDER_SETTINGS.acp.agentId;
  return {
    kind: AI_PROVIDER_KINDS.includes(source.kind) ? source.kind : 'local',
    acp: {
      agentId,
      command: typeof acp.command === 'string' ? acp.command.trim() : '',
      args: Array.isArray(acp.args) ? acp.args.filter(arg => typeof arg === 'string').slice(0, 40) : [],
      env: normalizeEnv(acp.env),
      idleTimeoutMinutes: ACP_IDLE_TIMEOUT_CHOICES.includes(Number(acp.idleTimeoutMinutes))
        ? Number(acp.idleTimeoutMinutes)
        : DEFAULT_AI_PROVIDER_SETTINGS.acp.idleTimeoutMinutes,
    },
  };
}

/** The command actually launched: the preset, unless the user overrode it. */
export function resolveAcpLaunch(provider = {}) {
  const { acp } = normalizeAiProviderSettings(provider);
  const preset = getAcpPreset(acp.agentId);
  const custom = acp.command || acp.agentId === 'custom';
  return {
    agentId: acp.agentId,
    label: preset.label,
    command: custom ? acp.command : preset.command,
    args: custom ? acp.args : preset.args,
    env: acp.env,
    idleTimeoutMinutes: acp.idleTimeoutMinutes,
  };
}

/** Stable key: a different key means the running agent must be restarted. */
export function acpLaunchKey(launch) {
  return JSON.stringify([launch.command, launch.args, launch.env]);
}

export function isAcpProviderConfigured(provider = {}) {
  const normalized = normalizeAiProviderSettings(provider);
  return normalized.kind === 'acp' && Boolean(resolveAcpLaunch(normalized).command);
}
