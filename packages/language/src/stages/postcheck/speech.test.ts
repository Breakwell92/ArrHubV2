import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { PluginError } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpSpeechLanguageId, speechLanguage } from './speech.js';

const sample = {
  bytes: new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]),
  fileName: 'sample.wav',
  mimeType: 'audio/wav',
};

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}

let server: Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve(undefined);
  });
  server = undefined;
});

/** Listens on the first free port of 4360 to 4369 on loopback, the range kept for these tests. */
async function listenOnTestPort(server: Server): Promise<number> {
  for (let port = 4360; port <= 4369; port += 1) {
    const bound = await new Promise<boolean>((resolve) => {
      const onError = () => {
        resolve(false);
      };
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve(true);
      });
    });
    if (bound) return port;
  }
  throw new Error('No free port between 4360 and 4369');
}

/** A fake transcription server on loopback. */
async function fake(answer: (response: ServerResponse) => void) {
  const seen: Seen[] = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      seen.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString('latin1'),
      });
      answer(response);
    });
  });
  const port = await listenOnTestPort(server);
  return { url: `http://127.0.0.1:${String(port)}`, seen };
}

const json =
  (body: unknown, status = 200) =>
  (response: ServerResponse) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };

describe('speechLanguage', () => {
  it.each([
    ['english', 'en'],
    ['Japanese', 'ja'],
    ['en', 'en'],
    ['pt-BR', 'pt'],
    ['castilian', 'es'],
    ['chinese', 'zh'],
  ])('reads %s as %s', (value, expected) => {
    expect(speechLanguage(value)).toBe(expected);
  });

  it.each([undefined, '', 'und', 'klingonish', 'xx'])('knows no language in %s', (value) => {
    expect(speechLanguage(value)).toBeUndefined();
  });
});

// Each test makes requests on this machine, which can be slow while other suites run.
describe('HttpSpeechLanguageId', { timeout: 20_000 }, () => {
  it('posts the sample as an OpenAI-style transcription and reads the language', async () => {
    const { url, seen } = await fake(
      json({ task: 'transcribe', language: 'english', duration: 30, text: 'Hello there.' }),
    );
    const model = new HttpSpeechLanguageId({ url: `${url}/`, model: 'small', apiKey: 'k-123456' });
    expect(await model.identify(sample)).toBe('en');

    const [request] = seen;
    expect(request).toMatchObject({ method: 'POST', url: '/v1/audio/transcriptions' });
    expect(request?.headers.authorization).toBe('Bearer k-123456');
    expect(request?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(request?.body).toMatch(/name="model"\r\n\r\nsmall\r\n/);
    expect(request?.body).toMatch(/name="response_format"\r\n\r\nverbose_json\r\n/);
    expect(request?.body).toMatch(/name="file"; filename="sample.wav"\r\nContent-Type: audio\/wav/);
    expect(request?.body).toContain('RIFF\u0001\u0002\u0003\u0004');
    // The model listens for itself: no hint, and nothing about the title.
    expect(request?.body).not.toMatch(/name="language"|name="prompt"/);
  });

  it('keeps a path under the address, and sends no key when there is none', async () => {
    const { url, seen } = await fake(json({ language: 'ja' }));
    const model = new HttpSpeechLanguageId({ url: `${url}/whisper` });
    expect(await model.identify(sample)).toBe('ja');
    expect(seen[0]?.url).toBe('/whisper/v1/audio/transcriptions');
    expect(seen[0]?.headers.authorization).toBeUndefined();
    expect(seen[0]?.body).toMatch(/name="model"\r\n\r\nwhisper-1\r\n/);
  });

  it('gives undefined when no language comes back', async () => {
    const { url } = await fake(json({ text: 'la la la' }));
    expect(await new HttpSpeechLanguageId({ url }).identify(sample)).toBeUndefined();
  });

  it.each([
    [401, 'auth'],
    [400, 'bad_response'],
    [503, 'unreachable'],
  ])('turns %i into a %s PluginError', async (status, kind) => {
    const { url } = await fake(json({ error: 'no' }, status));
    const failed = new HttpSpeechLanguageId({ url }).identify(sample);
    await expect(failed).rejects.toBeInstanceOf(PluginError);
    await expect(failed).rejects.toMatchObject({ kind });
  });

  it('says an answer that is not JSON is bad', async () => {
    const { url } = await fake((response) => {
      response.end('<html>');
    });
    await expect(new HttpSpeechLanguageId({ url }).identify(sample)).rejects.toMatchObject({
      kind: 'bad_response',
    });
  });

  it('gives up after the timeout, without the address in the message', async () => {
    const { url } = await fake(() => {
      // Never answers.
    });
    const failed = new HttpSpeechLanguageId({ url, timeoutMs: 50 }).identify(sample);
    await expect(failed).rejects.toMatchObject({
      kind: 'unreachable',
      message: 'The speech model did not answer in time',
    });
    server?.closeAllConnections();
  });

  it('is unreachable when nothing listens', async () => {
    const { url } = await fake(json({}));
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
    await expect(new HttpSpeechLanguageId({ url }).identify(sample)).rejects.toMatchObject({
      kind: 'unreachable',
      message: 'The speech model could not be reached',
    });
  });
});
