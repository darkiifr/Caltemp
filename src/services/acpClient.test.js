import { describe, expect, it } from 'vitest';
import { ACP_AUTH_REQUIRED, AcpConnection, refusePermission } from './acpClient';

function fakeAgent(handler) {
  const sent = [];
  let connection;
  const transport = {
    send: async (line) => {
      const message = JSON.parse(line);
      sent.push(message);
      if (message.method && message.id !== undefined) {
        await Promise.resolve();
        handler(message, (payload) => connection.receive(JSON.stringify({ jsonrpc: '2.0', ...payload })));
      }
    },
    close: () => {},
  };
  connection = new AcpConnection(transport);
  return { connection, sent };
}

describe('AcpConnection', () => {
  it('initializes without advertising file system or terminal access', async () => {
    const { connection, sent } = fakeAgent((message, reply) => {
      reply({ id: message.id, result: { protocolVersion: 1, agentInfo: { name: 'agent' }, authMethods: [{ id: 'x', name: 'X' }] } });
    });
    const agent = await connection.initialize();
    expect(agent.info.name).toBe('agent');
    expect(sent[0].params).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  });

  it('streams the agent message chunks of a prompt turn', async () => {
    const { connection } = fakeAgent((message, reply) => {
      if (message.method === 'session/prompt') {
        const update = text => reply({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
        reply({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hmm' } } } });
        update('Bon');
        update('jour');
        reply({ id: message.id, result: { stopReason: 'end_turn' } });
      }
    });
    const chunks = [];
    const result = await connection.prompt('s1', 'Salut', { onText: text => chunks.push(text) });
    expect(result).toEqual({ text: 'Bonjour', stopReason: 'end_turn' });
    expect(chunks).toEqual(['Bon', 'Bonjour']);
  });

  it('passes the system prompt only to agents that accept it, and picks a read-only mode', async () => {
    const { connection, sent } = fakeAgent((message, reply) => {
      if (message.method === 'initialize') reply({ id: message.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { systemPrompt: { mode: {} } } } } });
      if (message.method === 'session/new') reply({ id: message.id, result: { sessionId: 's', modes: { currentModeId: 'auto', availableModes: [{ id: 'auto' }, { id: 'read-only' }] } } });
      if (message.method === 'session/set_mode') reply({ id: message.id, result: {} });
    });
    await connection.initialize();
    const session = await connection.newSession({ cwd: '/tmp/w', systemText: 'Tu es Dexter.' });
    expect(session.systemPromptApplied).toBe(true);
    expect(sent.find(m => m.method === 'session/new').params).toMatchObject({
      cwd: '/tmp/w',
      mcpServers: [],
      systemPrompt: { mode: 'override', content: [{ type: 'text', text: 'Tu es Dexter.' }] },
    });
    expect(sent.find(m => m.method === 'session/set_mode').params).toEqual({ sessionId: 's', modeId: 'read-only' });
  });

  it('refuses every permission request and unknown client methods', async () => {
    const { connection, sent } = fakeAgent(() => {});
    connection.receive(JSON.stringify({
      jsonrpc: '2.0', id: 7, method: 'session/request_permission',
      params: { sessionId: 's', toolCall: {}, options: [{ optionId: 'ok', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] },
    }));
    connection.receive(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'fs/read_text_file', params: {} }));
    await Promise.resolve();
    expect(sent[0]).toEqual({ jsonrpc: '2.0', id: 7, result: { outcome: { outcome: 'selected', optionId: 'no' } } });
    expect(sent[1].error.code).toBe(-32601);
    expect(refusePermission({ options: [] })).toEqual({ outcome: { outcome: 'cancelled' } });
  });

  it('reports auth_required with its error code, and rejects pending calls when the agent exits', async () => {
    const { connection } = fakeAgent((message, reply) => {
      if (message.method === 'session/new') reply({ id: message.id, error: { code: ACP_AUTH_REQUIRED, message: 'Authentication required' } });
    });
    await expect(connection.newSession({ cwd: '/' })).rejects.toMatchObject({ code: ACP_AUTH_REQUIRED });

    const silent = fakeAgent(() => {});
    const pending = silent.connection.request('session/prompt', {});
    silent.connection.handleExit({ code: 1, stderr: 'boom' });
    await expect(pending).rejects.toThrow(/code 1/);
  });

  it('ignores non-JSON lines printed by the agent', () => {
    const { connection } = fakeAgent(() => {});
    expect(() => connection.receive('Downloading package…')).not.toThrow();
  });
});
