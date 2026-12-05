import { describe, expect, it } from 'vitest';
import { buildAgentSystemText, describeToolsForPrompt, planAcpPrompt, renderTranscriptForAgent } from './acpPrompt';
import { extractInlineToolCalls } from '../services/dexterAgent';
import { DEXTER_TOOLS } from './dexterTools';

describe('acpPrompt', () => {
  it('describes the tools with their parameters and the call format', () => {
    const text = describeToolsForPrompt(DEXTER_TOOLS);
    expect(text).toContain('<tool_call>{"name"');
    expect(text).toContain('• create_event');
    expect(text).toMatch(/- title \(obligatoire\)/);
    expect(text).toMatch(/recurrence.*valeurs :/);
  });

  it('puts the system prompt and the tools in the instructions', () => {
    const system = buildAgentSystemText([{ role: 'system', content: 'Tu es Dexter.' }], DEXTER_TOOLS);
    expect(system.startsWith('Tu es Dexter.')).toBe(true);
    expect(system).toContain('OUTILS DE CALTEMP');
  });

  it('renders the history, then the request', () => {
    const text = renderTranscriptForAgent([
      { role: 'system', content: 'S' },
      { role: 'user', content: 'Bonjour' },
      { role: 'assistant', content: 'Salut !' },
      { role: 'user', content: 'Qu’ai-je demain ?' },
    ], { systemText: 'S' });
    expect(text).toMatch(/^<instructions>\nS\n<\/instructions>/);
    expect(text).toContain('<historique>\n[Utilisateur]\nBonjour\n\n[Dexter]\nSalut !\n</historique>');
    expect(text.endsWith('Qu’ai-je demain ?')).toBe(true);
  });

  it('round-trips tool calls in the format the agent loop reads', () => {
    const text = renderTranscriptForAgent([
      { role: 'assistant', content: '', tool_calls: [{ id: '1', type: 'function', function: { name: 'list_events', arguments: '{"from":"2026-12-06T00:00"}' } }] },
      { role: 'tool', tool_call_id: '1', name: 'list_events', content: '{"events":[]}' },
    ]);
    expect(extractInlineToolCalls(text)).toEqual([{ name: 'list_events', arguments: { from: '2026-12-06T00:00' } }]);
    expect(text).toContain('<tool_result name="list_events">\n{"events":[]}\n</tool_result>');
  });

  it('continues the session with only the tool results of the same answer', () => {
    const first = [{ role: 'system', content: 'S' }, { role: 'user', content: 'Crée un rendez-vous' }];
    const step1 = planAcpPrompt(null, first);
    expect(step1.reuse).toBe(false);

    const second = [
      ...first,
      { role: 'assistant', content: '<tool_call>{}</tool_call>', tool_calls: [{ id: 'a', function: { name: 'create_event', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', name: 'create_event', content: '{"ok":true}' },
    ];
    const step2 = planAcpPrompt({ signatures: step1.signatures }, second);
    expect(step2.reuse).toBe(true);
    expect(step2.messages).toEqual([second[3]]);

    // A new question with a trimmed history starts over.
    const other = planAcpPrompt({ signatures: step2.signatures }, [{ role: 'system', content: 'S' }, { role: 'user', content: 'Autre' }]);
    expect(other.reuse).toBe(false);
  });
});
