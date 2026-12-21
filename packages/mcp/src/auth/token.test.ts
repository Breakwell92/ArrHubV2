import { describe, expect, it } from 'vitest';
import { bearerToken, createMcpToken, hashMcpToken, mcpTokenMatches } from './token.js';

describe('MCP tokens', () => {
  it('are long, random and marked as MCP tokens', () => {
    const one = createMcpToken();
    expect(one).toMatch(/^arrhub_mcp_[\w-]{43}$/);
    expect(createMcpToken()).not.toBe(one);
  });

  it('are kept as a SHA-256 hash and matched against it', () => {
    const token = createMcpToken();
    const stored = hashMcpToken(token);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(token);
    expect(mcpTokenMatches(token, stored)).toBe(true);
    expect(mcpTokenMatches(`${token}x`, stored)).toBe(false);
    expect(mcpTokenMatches(token, 'short')).toBe(false);
  });

  it('come from a Bearer header', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer  abc')).toBe('abc');
    expect(bearerToken('Basic abc')).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });
});
