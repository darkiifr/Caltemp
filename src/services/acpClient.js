// Minimal Agent Client Protocol (ACP) client: JSON-RPC 2.0, one message per
// line over the agent's stdio (relayed by src-tauri/src/acp.rs).
// Spec: https://agentclientprotocol.com — protocol version 1.
//
// Caltemp only borrows the agent's model: it advertises no file system nor
// terminal capability, and refuses every permission the agent asks for, so
// the agent cannot touch the user's files on Dexter's behalf.

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_AUTH_REQUIRED = -32000;
const METHOD_NOT_FOUND = -32601;

export class AcpError extends Error {
  constructor(message, { code, data } = {}) {
    super(message);
    this.name = 'AcpError';
    this.code = code;
    this.data = data;
  }
}

/** Picks the answer to `session/request_permission`: always a refusal. */
export function refusePermission(params = {}) {
  const options = Array.isArray(params.options) ? params.options : [];
  const reject = options.find(option => option.kind === 'reject_once')
    || options.find(option => option.kind === 'reject_always');
  return reject
    ? { outcome: { outcome: 'selected', optionId: reject.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}

/**
 * `transport` = { send(line): Promise, close(): void }. Feed incoming lines
 * with `receive(line)` and the end of the process with `handleExit(info)`.
 */
export class AcpConnection {
  constructor(transport, { clientInfo } = {}) {
    this.transport = transport;
    this.clientInfo = clientInfo || { name: 'caltemp', title: 'Caltemp', version: '1.0.0' };
    this.nextId = 1;
    this.pending = new Map();
    this.sessionListeners = new Map();
    this.closed = false;
    this.exitInfo = null;
    this.agent = null;
  }

  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return; // Agents sometimes log to stdout: ignore what is not JSON.
    }
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return;

    if (message.method && message.id !== undefined && message.id !== null) {
      this.handleRequest(message);
    } else if (message.method) {
      this.handleNotification(message);
    } else if (message.id !== undefined && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        reject(new AcpError(message.error.message || 'Erreur de l’agent.', message.error));
      } else {
        resolve(message.result ?? null);
      }
    }
  }

  handleExit({ code = null, stderr = '' } = {}) {
    this.closed = true;
    this.exitInfo = { code, stderr };
    const error = new AcpError(describeExit({ code, stderr }), { code: 'exited', data: { stderr } });
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
    this.onExit?.(this.exitInfo);
  }

  handleNotification(message) {
    if (message.method === 'session/update') {
      const params = message.params || {};
      this.sessionListeners.get(params.sessionId)?.(params.update || {});
    }
  }

  handleRequest(message) {
    const reply = (payload) => this.write({ jsonrpc: '2.0', id: message.id, ...payload });
    if (message.method === 'session/request_permission') {
      reply({ result: refusePermission(message.params) });
      return;
    }
    // fs/*, terminal/*… were not advertised in clientCapabilities.
    reply({ error: { code: METHOD_NOT_FOUND, message: `Caltemp ne fournit pas ${message.method}.` } });
  }

  write(message) {
    if (this.closed) return Promise.reject(new AcpError('L’agent est arrêté.', { code: 'exited' }));
    return Promise.resolve(this.transport.send(JSON.stringify(message)));
  }

  request(method, params, { signal } = {}) {
    if (this.closed) return Promise.reject(new AcpError(describeExit(this.exitInfo || {}), { code: 'exited' }));
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: '2.0', id, method, params }).catch((error) => {
        this.pending.delete(id);
        reject(error);
      });
      signal?.addEventListener?.('abort', () => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  }

  notify(method, params) {
    return this.write({ jsonrpc: '2.0', method, params }).catch(() => {});
  }

  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: this.clientInfo,
    });
    this.agent = {
      protocolVersion: result?.protocolVersion,
      info: result?.agentInfo || null,
      capabilities: result?.agentCapabilities || {},
      authMethods: Array.isArray(result?.authMethods) ? result.authMethods : [],
    };
    if (this.agent.protocolVersion !== undefined && this.agent.protocolVersion !== ACP_PROTOCOL_VERSION) {
      throw new AcpError(`Version ACP non prise en charge par Caltemp (${this.agent.protocolVersion}).`);
    }
    return this.agent;
  }

  /** True when the agent accepts a system prompt in `session/new`. */
  supportsSystemPrompt() {
    return Boolean(this.agent?.capabilities?.sessionCapabilities?.systemPrompt);
  }

  async newSession({ cwd, systemText = '' }) {
    const params = { cwd, mcpServers: [] };
    if (systemText && this.supportsSystemPrompt()) {
      params.systemPrompt = { mode: 'override', content: [{ type: 'text', text: systemText }] };
    }
    const result = await this.request('session/new', params);
    const sessionId = result?.sessionId;
    if (!sessionId) throw new AcpError('L’agent n’a pas ouvert de session.');
    // Codex offers a read-only mode: nothing could be modified even if a tool slipped through.
    const modes = result?.modes?.availableModes || [];
    const readOnly = modes.find(mode => mode.id === 'read-only');
    if (readOnly && result?.modes?.currentModeId !== readOnly.id) {
      await this.request('session/set_mode', { sessionId, modeId: readOnly.id }).catch(() => {});
    }
    return { sessionId, systemPromptApplied: Boolean(params.systemPrompt) };
  }

  /**
   * Sends one prompt and collects the answer. `onText(fullText, chunk)` is
   * called for each streamed piece. Resolves `{ text, stopReason }`.
   */
  async prompt(sessionId, text, { signal, onText } = {}) {
    let collected = '';
    this.sessionListeners.set(sessionId, (update) => {
      if (update.sessionUpdate !== 'agent_message_chunk') return;
      const chunk = update.content?.type === 'text' ? update.content.text || '' : '';
      if (!chunk) return;
      collected += chunk;
      onText?.(collected, chunk);
    });
    const onAbort = () => this.notify('session/cancel', { sessionId });
    signal?.addEventListener?.('abort', onAbort, { once: true });
    try {
      const result = await this.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      }, { signal });
      return { text: collected, stopReason: result?.stopReason || 'end_turn' };
    } finally {
      signal?.removeEventListener?.('abort', onAbort);
      this.sessionListeners.delete(sessionId);
    }
  }

  authenticate(methodId) {
    return this.request('authenticate', { methodId });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.transport.close?.();
  }
}

export function describeExit({ code, stderr } = {}) {
  const tail = String(stderr || '').trim().split('\n').slice(-6).join('\n');
  const lower = tail.toLowerCase();
  if (/command not found|enoent|not recognized/.test(lower)) {
    return 'La commande de l’agent est introuvable. Vérifiez que Node.js (npx) ou la CLI de l’agent est installé.';
  }
  if (/eai_again|enotfound|network|getaddrinfo/.test(lower)) {
    return 'L’agent n’a pas pu être téléchargé : vérifiez la connexion Internet.';
  }
  const base = code === null || code === undefined
    ? 'L’agent s’est arrêté.'
    : `L’agent s’est arrêté (code ${code}).`;
  return tail ? `${base}\n${tail}` : base;
}
