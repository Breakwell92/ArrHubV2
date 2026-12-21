import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Registry } from '../../registry/registry.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createAiFeature } from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const key = 'sk-local-very-secret-key';

/** An OpenAI-compatible server on loopback that answers `{"ok": true}`, or `status`. */
const fakeModel = async (status = 200) => {
  const seen: { headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      seen.push({ headers: request.headers, body });
      response.writeHead(status, { 'content-type': 'application/json' });
      const content = JSON.stringify({ ok: true });
      response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}/v1`, seen };
};

const start = async () => {
  let registry: Registry | undefined;
  const feature = createAiFeature();
  const server = await createTestApp({
    features: {
      ai: (context) => {
        registry = context.registry;
        return feature(context);
      },
    },
  });
  cleanups.push(() => server.app.close());
  if (!registry) throw new Error('the feature did not load');
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>(), text: response.body };
  };
  return { ...server, registry, send };
};

describe('AI settings', () => {
  it('has defaults and no client before AI is set up', async () => {
    const { send, registry } = await start();
    expect((await send('GET', '/api/ai/settings')).body).toEqual({
      fallback: 'none',
      timeoutSeconds: 30,
      autoGrab: 'when_confident',
      autoPickClosest: true,
    });
    expect(registry.ai).toBeUndefined();
  });

  it('stores the key but never shows or logs it', async () => {
    const model = await fakeModel();
    const { send, database, lines } = await start();
    const saved = await send('PATCH', '/api/ai/settings', {
      local: { protocol: 'openai', baseUrl: model.url, model: 'qwen3:14b', apiKey: key },
      timeoutSeconds: 20,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      local: { protocol: 'openai', baseUrl: model.url, model: 'qwen3:14b', hasApiKey: true },
      timeoutSeconds: 20,
    });
    expect(database.ai.getApiKey('local')).toBe(key);
    const read = await send('GET', '/api/ai/settings');
    for (const text of [saved.text, read.text, lines.join('\n')]) expect(text).not.toContain(key);
  });

  it('keeps the key for the same address, and drops it for another', async () => {
    const { send, database } = await start();
    await send('PATCH', '/api/ai/settings', {
      local: { baseUrl: 'http://192.168.1.20:11434/v1', model: 'qwen3:14b', apiKey: key },
    });
    await send('PATCH', '/api/ai/settings', { local: { model: 'qwen3:32b' }, fallback: 'none' });
    expect(database.ai.getApiKey('local')).toBe(key);
    const moved = await send('PATCH', '/api/ai/settings', {
      local: { baseUrl: 'http://evil.example/v1' },
    });
    expect(moved.body).toMatchObject({ local: { model: 'qwen3:32b', hasApiKey: false } });
    expect(database.ai.getApiKey('local')).toBeUndefined();
  });

  it('fills in Anthropic and a current model for an Anthropic fallback', async () => {
    const { send, database } = await start();
    const saved = await send('PATCH', '/api/ai/settings', {
      fallback: 'frontier',
      frontier: { protocol: 'anthropic', apiKey: key },
    });
    expect(saved.body).toMatchObject({
      fallback: 'frontier',
      frontier: {
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-5-5',
        hasApiKey: true,
      },
    });
    expect(database.ai.getApiKey('frontier')).toBe(key);
  });

  it('removes an endpoint and its key with null', async () => {
    const { send, database } = await start();
    await send('PATCH', '/api/ai/settings', {
      local: { baseUrl: 'http://127.0.0.1:1/v1', model: 'm', apiKey: key },
    });
    const removed = await send('PATCH', '/api/ai/settings', { local: null });
    expect(removed.body).not.toHaveProperty('local');
    expect(database.ai.getApiKey('local')).toBeUndefined();
  });

  it.each([
    [{ fallback: 'frontier' }, 'body.frontier'],
    [{ local: { model: 'm' } }, 'body.local.baseUrl'],
    [{ local: { baseUrl: 'http://host/v1?key=abc', model: 'm' } }, 'body.local.baseUrl'],
    [{ local: { baseUrl: 'http://me:pw@host/v1', model: 'm' } }, 'body.local.baseUrl'],
  ])('refuses %j', async (body, path) => {
    const { send } = await start();
    const answer = await send('PATCH', '/api/ai/settings', body);
    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ errors: [{ path }] });
  });

  it('sets and clears the speech check address', async () => {
    const { send } = await start();
    const url = 'http://192.168.1.20:9000/';
    expect((await send('PATCH', '/api/ai/settings', { speechCheckUrl: url })).body).toMatchObject({
      speechCheckUrl: url,
    });
    expect((await send('PATCH', '/api/ai/settings', { timeoutSeconds: 10 })).body).toMatchObject({
      speechCheckUrl: url,
    });
    const cleared = await send('PATCH', '/api/ai/settings', { speechCheckUrl: null });
    expect(cleared.body).not.toHaveProperty('speechCheckUrl');
  });

  it('builds the client in the registry from the settings and the key', async () => {
    const model = await fakeModel();
    const { send, registry } = await start();
    await send('PATCH', '/api/ai/settings', {
      local: { baseUrl: model.url, model: 'qwen3:14b', apiKey: key },
    });
    const answer = await registry.ai?.complete({
      system: 'Test.',
      prompt: 'Test.',
      schema: z.object({ ok: z.boolean() }),
    });
    expect(answer).toEqual({
      reachable: true,
      endpoint: 'local',
      model: 'qwen3:14b',
      value: { ok: true },
    });
    expect(model.seen[0]?.headers.authorization).toBe(`Bearer ${key}`);

    await send('PATCH', '/api/ai/settings', { local: null });
    expect(registry.ai).toBeUndefined();
  });
});

describe('AI connection test', () => {
  it('tests unsaved changes with the stored key, and saves nothing', async () => {
    const model = await fakeModel();
    const { send, database } = await start();
    await send('PATCH', '/api/ai/settings', {
      local: { baseUrl: model.url, model: 'qwen3:14b', apiKey: key },
    });
    const result = await send('POST', '/api/ai/test', {
      endpoint: 'local',
      changes: { model: 'qwen3:32b' },
    });
    expect(result.body).toMatchObject({ ok: true });
    expect((result.body as { message: string }).message).toMatch(/^qwen3:32b answered in/);
    expect(model.seen[0]?.headers.authorization).toBe(`Bearer ${key}`);
    expect(model.seen[0]?.body).toContain('qwen3:32b');
    expect(database.ai.get()?.local?.model).toBe('qwen3:14b');
  });

  it('says why a test failed', async () => {
    const model = await fakeModel(401);
    const { send } = await start();
    const result = await send('POST', '/api/ai/test', {
      endpoint: 'frontier',
      changes: { protocol: 'openai', baseUrl: model.url, model: 'gpt', apiKey: key },
    });
    expect(result.body).toEqual({
      ok: false,
      message: 'The frontier model: the API key was refused',
    });
    expect(result.text).not.toContain(key);
  });

  it('refuses to test an endpoint with no address', async () => {
    const { send } = await start();
    expect((await send('POST', '/api/ai/test', { endpoint: 'local' })).status).toBe(400);
  });
});
