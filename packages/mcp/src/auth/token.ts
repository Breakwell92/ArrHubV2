import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const prefix = 'arrhub_mcp_';

/** A new MCP token. Only its hash is kept, so it can be shown once. */
export const createMcpToken = (): string => prefix + randomBytes(32).toString('base64url');

/** How the token is stored: the SHA-256 of its text, in lower case hex, like a device token. */
export const hashMcpToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** True when the token matches the stored hash. Takes the same time whatever was sent. */
export const mcpTokenMatches = (token: string, storedHash: string): boolean => {
  const sent = Buffer.from(hashMcpToken(token));
  const stored = Buffer.from(storedHash);
  return sent.length === stored.length && timingSafeEqual(sent, stored);
};

/** The token in an `Authorization: Bearer` header, or undefined. */
export const bearerToken = (header: string | undefined): string | undefined =>
  /^Bearer +(\S+)$/i.exec(header ?? '')?.[1];
