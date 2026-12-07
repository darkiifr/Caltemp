import { describe, expect, it } from 'vitest';
import {
  formatCommandLine,
  isAcpProviderConfigured,
  normalizeAiProviderSettings,
  resolveAcpLaunch,
  splitCommandLine,
} from './aiProviderSettings';

describe('aiProviderSettings', () => {
  it('defaults to the local model', () => {
    expect(normalizeAiProviderSettings(undefined).kind).toBe('local');
    expect(normalizeAiProviderSettings({ kind: 'cloud' }).kind).toBe('local');
  });

  it('launches the preset unless a command overrides it', () => {
    expect(resolveAcpLaunch({ kind: 'acp', acp: { agentId: 'codex' } })).toMatchObject({
      command: 'npx',
      args: ['-y', '@zed-industries/codex-acp@latest'],
    });
    expect(resolveAcpLaunch({ kind: 'acp', acp: { agentId: 'claude', command: 'claude-agent-acp', args: [] } })).toMatchObject({
      command: 'claude-agent-acp',
      args: [],
    });
  });

  it('needs a command for a custom agent', () => {
    expect(isAcpProviderConfigured({ kind: 'acp', acp: { agentId: 'custom' } })).toBe(false);
    expect(isAcpProviderConfigured({ kind: 'acp', acp: { agentId: 'custom', command: 'opencode', args: ['acp'] } })).toBe(true);
    expect(isAcpProviderConfigured({ kind: 'local', acp: { agentId: 'claude' } })).toBe(false);
  });

  it('keeps only valid environment variables', () => {
    const { acp } = normalizeAiProviderSettings({ acp: { env: { CODEX_HOME: '/x', 'bad key': 'y', N: 3 } } });
    expect(acp.env).toEqual({ CODEX_HOME: '/x' });
  });

  it('splits and formats command lines without a shell', () => {
    expect(splitCommandLine('npx -y "mon agent" --flag \'a b\'')).toEqual(['npx', '-y', 'mon agent', '--flag', 'a b']);
    expect(splitCommandLine('cmd ""')).toEqual(['cmd', '']);
    expect(formatCommandLine('npx', ['-y', 'mon agent'])).toBe('npx -y "mon agent"');
  });
});
