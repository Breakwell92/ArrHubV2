import { PluginError, type CallOptions } from '@arrhub/contracts';
import { z } from 'zod';
import type { HttpResponse } from '../torznab/http.js';

export interface SolveRequest {
  url: string;
  /** Only a form can be posted through FlareSolverr. */
  body?: { text: string; contentType: string } | undefined;
}

const AnswerSchema = z.object({
  status: z.string(),
  solution: z.object({ status: z.number().int(), response: z.string() }).optional(),
});

/**
 * Fetches a page through FlareSolverr, which opens it in a browser to get past Cloudflare. The
 * answer is the page as the browser has it. Errors carry no URL or server text.
 */
export async function solve(
  address: string,
  { url, body }: SolveRequest,
  { signal, timeoutMs = 60_000 }: CallOptions & { timeoutMs?: number } = {},
): Promise<HttpResponse> {
  signal?.throwIfAborted();
  if (body && body.contentType !== 'application/x-www-form-urlencoded') {
    throw new PluginError('bad_response', 'FlareSolverr can only send a form');
  }
  const command = body
    ? { cmd: 'request.post', url, postData: body.text, maxTimeout: timeoutMs }
    : { cmd: 'request.get', url, maxTimeout: timeoutMs };
  // FlareSolverr gives up after maxTimeout. This waits a little longer for it to say so.
  const timeout = AbortSignal.timeout(timeoutMs + 5_000);
  let answer: z.infer<typeof AnswerSchema>;
  try {
    const response = await fetch(new URL('v1', address.endsWith('/') ? address : `${address}/`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(command),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const parsed = AnswerSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new PluginError('bad_response', 'FlareSolverr did not answer properly');
    }
    answer = parsed.data;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof PluginError) throw error;
    const reason = timeout.aborted ? 'it took too long' : 'the connection failed';
    throw new PluginError('unreachable', `could not reach FlareSolverr: ${reason}`);
  }
  if (answer.status !== 'ok' || !answer.solution) {
    throw new PluginError('auth', 'FlareSolverr could not get past Cloudflare');
  }
  const { status, response } = answer.solution;
  return {
    status,
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: new TextEncoder().encode(unwrapJson(response)),
  };
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

/** A browser shows JSON inside a `<pre>`. This takes it back out. */
export function unwrapJson(page: string): string {
  const inside = /^\s*<html[^>]*>[\s\S]*?<body[^>]*>\s*<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(
    page,
  )?.[1];
  if (inside === undefined) return page;
  const text = inside.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name] ?? '');
  try {
    JSON.parse(text);
    return text;
  } catch {
    return page;
  }
}
