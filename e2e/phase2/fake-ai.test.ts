import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pickFrom, shortlistOf, startFakeAi, taskOf } from './fake-ai.js';
import type { FakeAi } from './fake-ai.js';

// The port range kept for this work's servers.
const port = 4562;
const closedPort = 4565;

const chat = (ai: FakeAi, body: object) =>
  fetch(`${ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const question = (schema: object, prompt = 'Which?', jsonMode = false) => ({
  model: 'fake-language-model',
  messages: [
    {
      role: 'system',
      content: jsonMode
        ? `Answer.\n\nAnswer with JSON only, matching this JSON schema:\n${JSON.stringify(schema)}`
        : 'Answer.',
    },
    { role: 'user', content: prompt },
  ],
  stream: false,
  response_format: jsonMode
    ? { type: 'json_object' }
    : { type: 'json_schema', json_schema: { name: 'answer', schema } },
});

const pickSchema = { type: 'object', properties: { choice: {}, reason: {} } };

const prompt = `Which release should be downloaded? It is an anime.

Shortlist, best rule score first:
[
{"n":1,"name":"A [Dual-Audio]","seeders":200,"audio":["ja","en"],"langSure":0.7,"score":80},
{"n":2,"name":"B [English Dub]","seeders":12,"audio":["en"],"langSure":0.8,"score":60}
]`;

describe('the fake model', () => {
  it('tells the questions apart by the answer they want', () => {
    expect(taskOf(pickSchema)).toBe('pick');
    expect(taskOf({ properties: { comparison: {} } })).toBe('compare');
    expect(taskOf({ properties: { audio: {}, subtitles: {}, confidence: {} } })).toBe('judge');
    expect(taskOf({ properties: { ok: {} } })).toBe('test');
    expect(taskOf({ properties: { other: {} } })).toBe('unknown');
  });

  it('picks the first release with English audio it is sure of', () => {
    const lines = shortlistOf(prompt);
    expect(lines.map(({ n }) => n)).toEqual([1, 2]);
    expect(pickFrom(lines)).toEqual({
      choice: 2,
      reason:
        'English dub confirmed (0.8 sure), 12 seeders; passed over 1 without sure English audio',
    });
    expect(pickFrom([{ n: 1, name: 'A', audio: ['ja'], langSure: 0.9 }]).choice).toBe(1);
    expect(shortlistOf('no list')).toEqual([]);
  });

  let ai: FakeAi;
  beforeAll(async () => {
    ai = await startFakeAi({ port });
  });
  afterAll(async () => {
    await ai.close();
  });

  it('answers like an OpenAI-compatible server, and keeps each request', async () => {
    const models = (await (await fetch(`${ai.baseUrl}/models`)).json()) as {
      data: { id: string }[];
    };
    expect(models.data.map(({ id }) => id)).toEqual([ai.model]);

    for (const jsonMode of [false, true]) {
      const response = await chat(ai, question(pickSchema, prompt, jsonMode));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        choices: { message: { content: string }; finish_reason: string }[];
      };
      expect(body.choices[0]?.finish_reason).toBe('stop');
      expect(JSON.parse(body.choices[0]?.message.content ?? '')).toMatchObject({ choice: 2 });
    }
    expect(ai.requests.map(({ task }) => task)).toEqual(['pick', 'pick']);
    expect(ai.picks).toHaveLength(2);
    expect(ai.requests[0]?.prompt).toBe(prompt);

    const unknown = await chat(ai, question({ properties: { other: {} } }));
    expect(unknown.status).toBe(400);
    expect((await fetch(`${ai.baseUrl}/embeddings`, { method: 'POST' })).status).toBe(404);
  });

  // Windows takes a few seconds to refuse a connection to a closed port.
  it('stops answering once closed', { timeout: 20_000 }, async () => {
    const other = await startFakeAi({ port: closedPort });
    await other.close();
    await other.close();
    await expect(fetch(`${other.baseUrl}/models`)).rejects.toThrow();
  });
});
