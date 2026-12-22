import type { FastifyReply, FastifyRequest } from 'fastify';
import { isFromFamilyEntrance } from './entrance.js';

export const sessionCookie = 'arrhub_session';
/** Half a year, after which a device asks for the password again. */
export const sessionLifetimeMs = 180 * 24 * 60 * 60_000;

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The token in the cookie. Browsers send a cookie by themselves, so a change asked for by another
 * site is refused here too, and not left to SameSite alone.
 */
export const tokenFromCookie = (request: FastifyRequest): string | undefined => {
  const site = request.headers['sec-fetch-site'];
  if (!safeMethods.has(request.method) && site !== undefined && site !== 'same-origin') {
    return undefined;
  }
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (pair.slice(0, at).trim() === sessionCookie) return pair.slice(at + 1).trim() || undefined;
  }
  return undefined;
};

/** Over plain http at home, a Secure cookie would never come back. */
const isHttps = (request: FastifyRequest) =>
  isFromFamilyEntrance(request) || request.headers['x-forwarded-proto'] === 'https';

const setCookie = (
  request: FastifyRequest,
  reply: FastifyReply,
  value: string,
  maxAgeSeconds: number,
) => {
  const parts = [
    `${sessionCookie}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${String(maxAgeSeconds)}`,
    ...(isHttps(request) ? ['Secure'] : []),
  ];
  reply.header('set-cookie', parts.join('; '));
};

export const setSessionCookie = (
  request: FastifyRequest,
  reply: FastifyReply,
  token: string,
): void => {
  setCookie(request, reply, token, sessionLifetimeMs / 1000);
};

export const clearSessionCookie = (request: FastifyRequest, reply: FastifyReply): void => {
  setCookie(request, reply, '', 0);
};

/** What a request signed in with, for calls the server makes to its own routes as the caller. */
export const signInHeaders = ({ headers }: FastifyRequest): Record<string, string> => ({
  ...(headers.authorization !== undefined && { authorization: headers.authorization }),
  ...(headers.cookie !== undefined && { cookie: headers.cookie }),
});
