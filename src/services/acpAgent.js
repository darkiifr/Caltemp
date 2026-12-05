// Runs Dexter on an ACP agent (Claude Code, Codex, Gemini CLI…): starts the
// agent on demand through the native layer, keeps one connection alive while
// Dexter is used, and stops it after a few idle minutes.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { acpLaunchKey, resolveAcpLaunch } from '../domain/aiProviderSettings';
import { buildAgentSystemText, planAcpPrompt, renderTranscriptForAgent } from '../domain/acpPrompt';
import { ACP_AUTH_REQUIRED, AcpConnection, AcpError, describeExit } from './acpClient';

const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

let current = null; // { key, processId, connection, ready, workspace, idleTimer, idleMs, sessionState }
const handlers = new Map(); // processId → { onLine, onExit }
const early = new Map(); // processId → events received before registration
let listenersReady = null;
const statusListeners = new Set();
let lastStatus = { state: 'idle' };

function publish(status) {
  lastStatus = status;
  for (const listener of statusListeners) listener(status);
}

export function getAcpStatus() {
  return lastStatus;
}

export function subscribeAcpStatus(listener) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function dispatch(id, kind, payload) {
  const handler = handlers.get(id);
  if (handler) {
    if (kind === 'line') handler.onLine(payload);
    else handler.onExit(payload);
    return;
  }
  const queue = early.get(id) || [];
  queue.push([kind, payload]);
  early.set(id, queue.slice(-200));
}

function ensureListeners() {
  if (!listenersReady) {
    listenersReady = Promise.all([
      listen('acp-message', event => dispatch(event.payload.id, 'line', event.payload.line)),
      listen('acp-exit', event => dispatch(event.payload.id, 'exit', event.payload)),
    ]);
  }
  return listenersReady;
}

function register(id, onLine, onExit) {
  handlers.set(id, {
    onLine,
    onExit: (payload) => {
      handlers.delete(id);
      onExit(payload);
    },
  });
  const queued = early.get(id) || [];
  early.delete(id);
  for (const [kind, payload] of queued) dispatch(id, kind, payload);
}

async function spawnProcess(launch, extraArgs = [], extraEnv = {}) {
  await ensureListeners();
  return invoke('acp_spawn', {
    command: launch.command,
    args: [...launch.args, ...extraArgs],
    env: { ...launch.env, ...extraEnv },
  });
}

/** Detects whether the agent's command (npx, claude…) can be found. */
export async function findAgentCommand(command) {
  if (!isTauri() || !command) return { found: false, path: null };
  try {
    return await invoke('acp_find_command', { command });
  } catch {
    return { found: false, path: null };
  }
}

function armIdleTimer() {
  if (!current) return;
  clearTimeout(current.idleTimer);
  current.idleTimer = setTimeout(() => stopAcpAgent(), current.idleMs);
}

export function stopAcpAgent() {
  if (!current) return;
  const { processId, connection, idleTimer } = current;
  clearTimeout(idleTimer);
  current = null;
  connection.close();
  invoke('acp_kill', { id: processId }).catch(() => {});
  publish({ state: 'idle' });
}

async function startAgent(launch, key) {
  const workspace = await invoke('acp_workspace');
  const processId = await spawnProcess(launch);
  const connection = new AcpConnection({
    send: line => invoke('acp_send', { id: processId, line }),
    close: () => invoke('acp_kill', { id: processId }).catch(() => {}),
  }, { clientInfo: { name: 'caltemp', title: 'Caltemp (Dexter)', version: '1.0.0' } });
  register(processId, line => connection.receive(line), info => connection.handleExit(info));
  const entry = {
    key,
    processId,
    connection,
    workspace,
    idleTimer: null,
    idleMs: launch.idleTimeoutMinutes * 60 * 1000,
    sessionState: null,
    ready: null,
  };
  connection.onExit = (info) => {
    if (current === entry) {
      clearTimeout(entry.idleTimer);
      current = null;
      publish({ state: 'stopped', message: describeExit(info) });
    }
  };
  entry.ready = connection.initialize().then((agent) => {
    publish({ state: 'ready', agent: agent.info, authMethods: agent.authMethods });
    return agent;
  });
  current = entry;
  publish({ state: 'starting', label: launch.label });
  try {
    await entry.ready;
  } catch (error) {
    if (current === entry) stopAcpAgent();
    throw error;
  }
  return entry;
}

/** Returns a connected, initialized agent for these settings (started if needed). */
export async function ensureAcpAgent(provider) {
  if (!isTauri()) throw new Error('Les agents ACP ne fonctionnent que dans l’application de bureau.');
  const launch = resolveAcpLaunch(provider);
  if (!launch.command) throw new Error('Choisissez un agent ou indiquez sa commande dans Réglages › IA.');
  const key = acpLaunchKey(launch);
  if (current && current.key !== key) stopAcpAgent();
  if (current && !current.connection.closed) {
    await current.ready;
    current.idleMs = launch.idleTimeoutMinutes * 60 * 1000;
    armIdleTimer();
    return current;
  }
  const entry = await startAgent(launch, key);
  armIdleTimer();
  return entry;
}

export class AcpAuthRequiredError extends Error {
  constructor(authMethods = []) {
    super('L’agent demande une connexion. Ouvrez Réglages › IA pour vous connecter avec votre abonnement.');
    this.name = 'AcpAuthRequiredError';
    this.authMethods = authMethods;
  }
}

function wrapAuth(error, entry) {
  if (error instanceof AcpError && error.code === ACP_AUTH_REQUIRED) {
    return new AcpAuthRequiredError(entry.connection.agent?.authMethods || []);
  }
  return error;
}

async function openSession(entry, systemText) {
  try {
    return await entry.connection.newSession({ cwd: entry.workspace, systemText });
  } catch (error) {
    throw wrapAuth(error, entry);
  }
}

/**
 * Same contract as ai.js `chatCompletion` for Dexter's loop:
 * resolves `{ content, toolCalls: [], usage: null, model }`.
 * Tool calls come back as `<tool_call>` blocks inside `content`.
 */
export async function acpChatCompletion({ messages, tools, provider, signal, onDelta }) {
  const entry = await ensureAcpAgent(provider);
  clearTimeout(entry.idleTimer);
  try {
    const systemText = buildAgentSystemText(messages, tools);
    const plan = planAcpPrompt(entry.sessionState?.systemText === systemText ? entry.sessionState : null, messages);
    let sessionId = plan.reuse ? entry.sessionState.sessionId : null;
    let promptText;
    if (sessionId) {
      promptText = renderTranscriptForAgent(plan.messages);
    } else {
      const session = await openSession(entry, systemText);
      sessionId = session.sessionId;
      promptText = renderTranscriptForAgent(messages, { systemText: session.systemPromptApplied ? '' : systemText });
    }
    entry.sessionState = null;

    let result;
    try {
      result = await entry.connection.prompt(sessionId, promptText, { signal, onText: onDelta });
    } catch (error) {
      throw wrapAuth(error, entry);
    }
    if (result.stopReason === 'refusal') {
      throw new Error('L’agent a refusé de répondre à cette demande.');
    }
    if (result.stopReason !== 'cancelled') {
      entry.sessionState = {
        sessionId,
        systemText,
        // The agent's answer becomes part of the transcript the next step sends.
        signatures: [...plan.signatures],
      };
    }
    const label = entry.connection.agent?.info?.title || entry.connection.agent?.info?.name || resolveAcpLaunch(provider).label;
    return { content: result.text, toolCalls: [], usage: null, model: label };
  } finally {
    armIdleTimer();
  }
}

/**
 * Signs in with one of the agent's `authMethods`: either the agent does it
 * itself (`authenticate`, e.g. ChatGPT login for Codex), or it names a command
 * to run (`type: "terminal"`, e.g. `claude auth login` for Claude).
 */
export async function loginAcpAgent(provider, method) {
  if (!method?.id) throw new Error('Méthode de connexion inconnue.');
  const launch = resolveAcpLaunch(provider);
  const terminal = method._meta?.['terminal-auth'];
  if (method.type === 'terminal' || (!method.type && terminal)) {
    stopAcpAgent();
    const command = terminal?.command && !method.type ? terminal.command : launch.command;
    const args = terminal?.command && !method.type ? terminal.args || [] : [...launch.args, ...(method.args || [])];
    const processId = await spawnProcess({ ...launch, command, args: [] }, args, method.env || {});
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        invoke('acp_kill', { id: processId }).catch(() => {});
        reject(new Error('La connexion a pris trop de temps. Réessayez, ou connectez-vous depuis un terminal.'));
      }, AUTH_TIMEOUT_MS);
      register(processId, () => {}, ({ code, stderr }) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(describeExit({ code, stderr })));
      });
    });
    return;
  }
  const entry = await ensureAcpAgent(provider);
  await entry.connection.authenticate(method.id);
}

/** Starts the agent and opens a session: the "Tester" button of the settings. */
export async function testAcpAgent(provider) {
  const entry = await ensureAcpAgent(provider);
  await openSession(entry, '');
  armIdleTimer();
  const info = entry.connection.agent?.info;
  return {
    name: info?.title || info?.name || resolveAcpLaunch(provider).label,
    version: info?.version || '',
  };
}
