// ACP agents (Claude Code, Codex, Gemini CLI…) take plain prompts and keep
// their own conversation. Dexter's tools are therefore described in the
// prompt and called with `<tool_call>{"name", "arguments"}</tool_call>`
// blocks, the format runDexterAgent already reads (extractInlineToolCalls).

export const ACP_TOOL_PROTOCOL = [
  'OUTILS DE CALTEMP',
  'Tu ne peux agir sur l’agenda qu’avec les outils ci-dessous. N’utilise AUCUN de tes propres outils (fichiers, terminal, éditeur, web) : ils sont désactivés ici.',
  'Pour appeler un outil, réponds uniquement avec un ou plusieurs blocs de ce format exact, puis arrête-toi :',
  '<tool_call>{"name": "nom_de_l_outil", "arguments": {"param": "valeur"}}</tool_call>',
  'Caltemp exécute l’outil et te renvoie le résultat dans un bloc <tool_result>. Tu réponds ensuite à l’utilisateur, ou tu appelles un autre outil.',
  'Quand tu n’as pas besoin d’outil, réponds normalement, en texte, sans bloc <tool_call>.',
].join('\n');

function describeParameters(parameters = {}) {
  const properties = parameters.properties || {};
  const required = new Set(parameters.required || []);
  const entries = Object.entries(properties);
  if (!entries.length) return '  (aucun paramètre)';
  return entries.map(([name, schema]) => {
    const details = [schema.type || 'string'];
    if (Array.isArray(schema.enum)) details.push(`valeurs : ${schema.enum.join(' | ')}`);
    if (schema.description) details.push(schema.description);
    return `  - ${name}${required.has(name) ? ' (obligatoire)' : ''} : ${details.join(' · ')}`;
  }).join('\n');
}

/** Text description of OpenAI-style `tools` for a model that has no tool API. */
export function describeToolsForPrompt(tools = []) {
  const blocks = tools
    .map(tool => tool?.function || tool)
    .filter(tool => tool?.name)
    .map(tool => `• ${tool.name} — ${tool.description || ''}\n${describeParameters(tool.parameters)}`);
  if (!blocks.length) return '';
  return `${ACP_TOOL_PROTOCOL}\n\n${blocks.join('\n')}`;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  return content == null ? '' : String(content);
}

/** One message of the OpenAI-style transcript, as prompt text. */
export function renderMessageForAgent(message = {}) {
  const content = textOf(message.content).trim();
  switch (message.role) {
    case 'system':
      return content;
    case 'user':
      return content ? `[Utilisateur]\n${content}` : '';
    case 'assistant': {
      const calls = (message.tool_calls || [])
        .map(call => `<tool_call>{"name": ${JSON.stringify(call.function?.name || '')}, "arguments": ${call.function?.arguments || '{}'}}</tool_call>`);
      const text = [content, ...calls].filter(Boolean).join('\n');
      return text ? `[Dexter]\n${text}` : '';
    }
    case 'tool':
      return `<tool_result name=${JSON.stringify(message.name || '')}>\n${content || '{}'}\n</tool_result>`;
    default:
      return content;
  }
}

/** The system message, with the tool catalogue appended. */
export function buildAgentSystemText(messages = [], tools = []) {
  const system = messages
    .filter(message => message.role === 'system')
    .map(message => textOf(message.content).trim())
    .filter(Boolean)
    .join('\n\n');
  return [system, describeToolsForPrompt(tools)].filter(Boolean).join('\n\n');
}

/**
 * Turns the OpenAI-style messages into the text of one ACP `session/prompt`.
 * `systemText` is included only when the agent could not take it as a
 * session system prompt. Assistant messages already in the agent's own
 * history are left out by the caller (see planAcpPrompt).
 */
export function renderTranscriptForAgent(messages = [], { systemText = '' } = {}) {
  const parts = [];
  if (systemText) parts.push(`<instructions>\n${systemText}\n</instructions>`);
  const conversation = messages.filter(message => message.role !== 'system');
  const history = conversation.slice(0, -1);
  const last = conversation[conversation.length - 1];
  const earlier = history.map(renderMessageForAgent).filter(Boolean);
  if (earlier.length && last?.role === 'user') {
    parts.push(`<historique>\n${earlier.join('\n\n')}\n</historique>`);
  } else {
    parts.push(...earlier);
  }
  if (last) {
    parts.push(last.role === 'user' ? textOf(last.content).trim() : renderMessageForAgent(last));
  }
  return parts.filter(Boolean).join('\n\n');
}

function signature(message = {}) {
  return JSON.stringify([
    message.role,
    textOf(message.content),
    message.tool_call_id || '',
    (message.tool_calls || []).map(call => [call.function?.name, call.function?.arguments]),
  ]);
}

/**
 * Decides whether a step can continue the agent's current session.
 * Within one Dexter answer, each step only appends the assistant turn (which
 * the agent produced itself) and the tool results: those results alone are
 * sent. Anything else starts a fresh session with the whole transcript.
 * Returns `{ reuse: boolean, messages }` where `messages` are the ones to send.
 */
export function planAcpPrompt(previous, messages = []) {
  const signatures = messages.map(signature);
  if (previous?.signatures?.length && previous.signatures.length < signatures.length) {
    const prefixMatches = previous.signatures.every((value, index) => value === signatures[index]);
    if (prefixMatches) {
      const delta = messages.slice(previous.signatures.length).filter(message => message.role !== 'assistant');
      if (delta.length) return { reuse: true, messages: delta, signatures };
    }
  }
  return { reuse: false, messages, signatures };
}
