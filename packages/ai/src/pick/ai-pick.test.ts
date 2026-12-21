import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { IndexerIdSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type { AiRequest, ParsedRelease } from '@arrhub/contracts';
import { FakeAiClient } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpAiClient } from '../client/client.js';
import { AiPick } from './ai-pick.js';
import { compareSystemPrompt, pickSystemPrompt } from './prompt.js';
import type { AiOfferCandidate, AiPickCandidate } from './shortlist.js';

const now = () => new Date('2026-12-21T10:00:00.000Z');
const gb = 1e9;

const parsed = (name: string, quality: string): ParsedRelease => ({
  rawTitle: name,
  alternativeTitles: [],
  seasons: [],
  episodes: [],
  absoluteEpisodes: [],
  complete: false,
  quality,
  releaseGroup: name.split('-').pop() ?? 'GRP',
  audioLanguages: [],
  subtitleLanguages: [],
  languageTokens: [],
  proper: false,
  repack: false,
});

const candidate = (
  n: number,
  name: string,
  quality: string,
  sizeGb: number,
  seeders: number,
  score: number,
): AiPickCandidate => {
  const id = ReleaseIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);
  return {
    release: {
      id,
      releaseName: name,
      parsed: parsed(name, quality),
      indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000aa'),
      sizeBytes: sizeGb * gb,
      seeders,
      publishDate: '2026-12-20T10:00:00.000Z',
    },
    entry: {
      releaseId: id,
      score,
      reasons: [],
      meetsRequirements: true,
      qualityName: quality,
      sizeBytes: sizeGb * gb,
      seeders,
    },
    maxSizeBytes: 60 * gb,
  };
};

const uhd = candidate(1, 'Some.Film.2024.2160p.BluRay.REMUX-FLUX', 'Remux-2160p', 38, 20, 90);
const web = candidate(2, 'Some.Film.2024.1080p.WEB-DL.DDP5.1-NTb', 'WEBDL-1080p', 4.2, 140, 80);
const candidates = [uhd, web];

const answering = (value: unknown) => {
  const ai = new FakeAiClient(() => value);
  const requests = (): AiRequest<unknown>[] =>
    ai.calls.filter(({ method }) => method === 'complete').map(({ args }) => args[0] as never);
  return { ai, requests };
};

describe('AiPick.pick', () => {
  it('grabs the release the model chooses, with its one-line reason', async () => {
    const { ai, requests } = answering({
      choice: 2,
      reason: '  1080p WEB, 4.2 GB, 140 seeders;\n the 2160p copy is 38 GB for little gain. ',
    });
    const decision = await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates });
    expect(decision).toEqual({
      action: 'grab',
      releaseId: web.release.id,
      pickedBy: 'ai',
      reason: '1080p WEB, 4.2 GB, 140 seeders; the 2160p copy is 38 GB for little gain',
    });
    const [request] = requests();
    expect(request?.system).toBe(pickSystemPrompt);
    expect(request?.prompt).toContain(
      '{"n":2,"name":"Some.Film.2024.1080p.WEB-DL.DDP5.1-NTb","quality":"WEBDL-1080p",' +
        '"sizeGb":4.2,"limitGb":60,"seeders":140,"ageDays":1,"group":"NTb","score":80}',
    );
  });

  it('sends the top 10 only', async () => {
    const { ai, requests } = answering({ choice: 1, reason: 'Best' });
    const many = Array.from({ length: 12 }, () => web);
    await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates: many });
    expect(requests()[0]?.prompt).toContain('"n":10,');
    expect(requests()[0]?.prompt).not.toContain('"n":11,');
  });

  it('puts the taste in the prompt, and leaves out a taste that fails', async () => {
    const { ai, requests } = answering({ choice: 1, reason: 'Best' });
    const taste = 'prefers smaller files (from 5 manual choices)';
    await new AiPick({ ai, now, taste: () => taste }).pick({ mediaType: 'film', candidates });
    expect(requests()[0]?.prompt).toContain(`The user's taste: ${taste}`);
    const failing = () => {
      throw new Error('the database is closed');
    };
    await new AiPick({ ai, now, taste: failing }).pick({ mediaType: 'film', candidates });
    expect(requests()[1]?.prompt).not.toContain('taste');
  });

  it('makes a reason from the facts when the model gives none', async () => {
    const { ai } = answering({ choice: 2, reason: ' . ' });
    const decision = await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates });
    expect(decision).toMatchObject({
      reason: 'Picked by the AI: WEBDL-1080p, 4.2 GB, 140 seeders',
    });
  });

  it('grabs the top rule score when no AI answers and auto-pick closest match is on', async () => {
    const decision = await new AiPick({ ai: new FakeAiClient(), now }).pick({
      mediaType: 'film',
      candidates,
    });
    expect(decision).toEqual({
      action: 'grab',
      releaseId: uhd.release.id,
      pickedBy: 'rules',
      reason: 'The top rule score, 90 of 100, as no AI answered: no AI is set up',
    });
  });

  it('counts a choice off the list as no answer', async () => {
    const { ai } = answering({ choice: 3, reason: 'The third' });
    const decision = await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates });
    expect(decision).toMatchObject({ pickedBy: 'rules', releaseId: uhd.release.id });
  });

  it('sends the shortlist to Needs attention when no AI answers and auto-pick is off', async () => {
    const pick = new AiPick({ ai: new FakeAiClient(), autoPickClosest: () => false, now });
    expect(await pick.pick({ mediaType: 'film', candidates })).toEqual({
      action: 'ask',
      kind: 'ai_unreachable',
      reason:
        'No AI answered (no AI is set up) and Auto-pick closest match is off, so the shortlist ' +
        'waits for a choice',
    });
  });

  it('asks when there is nothing to pick from', async () => {
    const { ai, requests } = answering({ choice: 1, reason: 'x' });
    const decision = await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates: [] });
    expect(decision).toMatchObject({ action: 'ask', kind: 'approval_required' });
    expect(requests()).toEqual([]);
  });

  it('stops when aborted', async () => {
    const { ai } = answering({ choice: 1, reason: 'x' });
    const controller = new AbortController();
    controller.abort(new Error('stopping'));
    await expect(
      new AiPick({ ai, now }).pick(
        { mediaType: 'film', candidates },
        { signal: controller.signal },
      ),
    ).rejects.toThrow('stopping');
  });
});

describe('AiPick.compare', () => {
  const offers: AiOfferCandidate[] = [
    { ...uhd, kind: 'over_size', maxSizeBytes: 30 * gb },
    { ...web, kind: 'lower_quality' },
  ];

  it('writes one line comparing the two nearest offers', async () => {
    const { ai, requests } = answering({
      comparison:
        'The 2160p remux is 8 GB over the 30 GB limit; the 1080p WEB fits but looks worse.',
    });
    const line = await new AiPick({ ai, now }).compare({ mediaType: 'film', offers });
    expect(line).toBe(
      'The 2160p remux is 8 GB over the 30 GB limit; the 1080p WEB fits but looks worse',
    );
    const [request] = requests();
    expect(request?.system).toBe(compareSystemPrompt);
    expect(request?.prompt).toContain('"limitGb":30,');
    expect(request?.prompt).toContain('"short":"over_size"');
  });

  it('says nothing without two offers, or without an AI', async () => {
    const { ai, requests } = answering({ comparison: 'x' });
    expect(
      await new AiPick({ ai, now }).compare({ mediaType: 'film', offers: offers.slice(0, 1) }),
    ).toBeUndefined();
    expect(requests()).toEqual([]);
    const none = new AiPick({ ai: new FakeAiClient(), now });
    expect(await none.compare({ mediaType: 'film', offers })).toBeUndefined();
  });
});

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** An OpenAI-compatible model server on loopback that records each request body. */
const modelServer = async (content: string) => {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      bodies.push(raw);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, bodies };
};

describe('AiPick with a model server', () => {
  it('sends release data only, never metadata that slips into a candidate', async () => {
    const server = await modelServer(JSON.stringify({ choice: 1, reason: 'Fewer GB' }));
    const ai = new HttpAiClient({
      local: { protocol: 'openai', baseUrl: server.url, model: 'fake' },
      fallback: 'none',
      timeoutSeconds: 5,
    });
    // Stands for TMDB data on objects that should never carry it.
    const tainted = candidates.map((c) => ({
      ...c,
      title: 'Zorblax Tmdb Title',
      release: { ...c.release, overview: 'Quuxle Original overview', downloadUrl: 'magnet:?xt=1' },
    }));
    const decision = await new AiPick({ ai, now }).pick({ mediaType: 'film', candidates: tainted });
    expect(decision).toMatchObject({ action: 'grab', pickedBy: 'ai', reason: 'Fewer GB' });
    expect(server.bodies).toHaveLength(1);
    const [body] = server.bodies;
    expect(body).toContain('Some.Film.2024.1080p.WEB-DL.DDP5.1-NTb');
    expect(body).not.toMatch(/Zorblax|Quuxle|magnet|overview/);
  });
});
