// A fake OpenAI-compatible model for phase 2, run in the test process: the AI stage, mocked. It
// answers the server's pick, comparison, language judge and connection test from the facts in
// each prompt, with no model at all, and keeps every request so tests can check what was sent.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { listen } from '../src/http.js';

export type FakeAiTask = 'pick' | 'compare' | 'judge' | 'test';

export interface FakeAiRequest {
  task: FakeAiTask | 'unknown';
  /** The whole request body as it came, to look for what must never be sent. */
  body: string;
  system: string;
  prompt: string;
}

export interface FakeAi {
  /** The address for the AI settings, such as `http://127.0.0.1:4562/v1`. */
  baseUrl: string;
  /** The model's name for the AI settings. */
  model: string;
  /** Every chat request, oldest first. */
  requests: FakeAiRequest[];
  /** The picks it made, as it answered them. */
  picks: { choice: number; reason: string }[];
  /** Stops answering, as a model that is switched off. Safe to call twice. */
  close: () => Promise<void>;
}

/** One release as the pick prompt lists it. See `toShortlistLine` in `@arrhub/ai`. */
interface ShortlistLine {
  n: number;
  name: string;
  quality?: string;
  seeders?: number;
  audio?: string[];
  subs?: string[];
  langSure?: number;
}

const model = 'fake-language-model';
const sure = 0.8;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isEnglish = (code: string) => code === 'en' || code.startsWith('en-');

/** The answer's JSON schema: from `response_format`, or from the system text in JSON mode. */
function schemaOf(body: Record<string, unknown>, system: string): Record<string, unknown> {
  const format = body.response_format;
  if (isRecord(format) && isRecord(format.json_schema) && isRecord(format.json_schema.schema)) {
    return format.json_schema.schema;
  }
  const inline = /matching this JSON schema:\n(\{[\s\S]*\})\s*$/.exec(system)?.[1];
  if (!inline) return {};
  try {
    const parsed: unknown = JSON.parse(inline);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Which question it is, by the fields the answer must have. */
export function taskOf(schema: Record<string, unknown>): FakeAiTask | 'unknown' {
  const properties = isRecord(schema.properties) ? Object.keys(schema.properties) : [];
  if (properties.includes('choice')) return 'pick';
  if (properties.includes('comparison')) return 'compare';
  if (properties.includes('audio') && properties.includes('subtitles')) return 'judge';
  if (properties.includes('ok')) return 'test';
  return 'unknown';
}

/** The shortlist in a pick prompt, which is JSON, one release to a line. */
export function shortlistOf(prompt: string): ShortlistLine[] {
  const start = prompt.indexOf('[\n{');
  const end = prompt.lastIndexOf('}\n]');
  if (start < 0 || end < start) return [];
  try {
    const lines: unknown = JSON.parse(prompt.slice(start, end + 3));
    return Array.isArray(lines) ? (lines as ShortlistLine[]) : [];
  } catch {
    return [];
  }
}

/**
 * The pick: the first release whose English audio the language check is sure of, else the first.
 * The shortlist comes ranked by the language gate, then the rule score.
 */
export function pickFrom(lines: readonly ShortlistLine[]): { choice: number; reason: string } {
  const english = lines.find(
    ({ audio = [], langSure = 0 }) => audio.some(isEnglish) && langSure >= sure,
  );
  if (!english) return { choice: 1, reason: 'No sure English audio, so the top of the list' };
  const passed = lines.length - 1;
  const seeders = english.seeders === undefined ? '' : `, ${String(english.seeders)} seeders`;
  return {
    choice: english.n,
    reason:
      `English dub confirmed (${String(english.langSure)} sure)${seeders}; ` +
      `passed over ${String(passed)} without sure English audio`,
  };
}

function answerFor(task: FakeAiTask, prompt: string, picks: FakeAi['picks']): object {
  switch (task) {
    case 'pick': {
      const pick = pickFrom(shortlistOf(prompt));
      picks.push(pick);
      return pick;
    }
    case 'compare':
      return { comparison: 'The fake model sees little between them' };
    case 'judge':
      // Never sure, so a release the cheaper stages were unsure of stays unsure.
      return { audio: [], subtitles: [], confidence: 0.2, reason: 'The fake model cannot tell' };
    case 'test':
      return { ok: true };
  }
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

const send = (response: ServerResponse, status: number, body: object) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

/** Starts the fake model on this computer only. Port 0 picks a free one. */
export async function startFakeAi({ port = 0 }: { port?: number } = {}): Promise<FakeAi> {
  const requests: FakeAiRequest[] = [];
  const picks: FakeAi['picks'] = [];

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url ?? '/', 'http://fake').pathname;
    if (request.method === 'GET' && path === '/v1/models') {
      send(response, 200, { object: 'list', data: [{ id: model, object: 'model' }] });
      return;
    }
    if (request.method !== 'POST' || path !== '/v1/chat/completions') {
      send(response, 404, { error: { message: 'Not found' } });
      return;
    }
    const raw = await readBody(request);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      send(response, 400, { error: { message: 'The body is not JSON' } });
      return;
    }
    const messages = isRecord(body) && Array.isArray(body.messages) ? body.messages : [];
    const text = (role: string) =>
      messages
        .filter((message): message is Record<string, unknown> => isRecord(message))
        .filter((message) => message.role === role && typeof message.content === 'string')
        .map((message) => message.content as string)
        .join('\n');
    const system = text('system');
    const prompt = text('user');
    const task = isRecord(body) ? taskOf(schemaOf(body, system)) : 'unknown';
    requests.push({ task, body: raw, system, prompt });
    if (task === 'unknown') {
      send(response, 400, { error: { message: 'The fake model does not know this question' } });
      return;
    }
    send(response, 200, {
      id: `fake-${String(requests.length)}`,
      object: 'chat.completion',
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: JSON.stringify(answerFor(task, prompt, picks)) },
          finish_reason: 'stop',
        },
      ],
    });
  };

  const running = await listen(
    (request, response) => {
      handle(request, response).catch(() => {
        if (!response.headersSent) send(response, 500, { error: { message: 'The fake failed' } });
        else response.end();
      });
    },
    { port },
  );
  let closed: Promise<void> | undefined;
  return {
    baseUrl: `${running.url}/v1`,
    model,
    requests,
    picks,
    close: () => (closed ??= running.close()),
  };
}
