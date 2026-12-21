import { problemTypes } from '@arrhub/contracts';
import type { Problem } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GrabCap } from '../guards/grab-cap.js';
import { askedMessage, connect, mcpWith, yes } from '../guards/testing.js';
import type { Answer } from '../guards/testing.js';
import { checkTool } from '../registry/load.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { createGrabRelease } from './grab_release.js';

const titleId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';
const searchId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d02';
const indexerId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d03';
const sure = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e01';
const unsure = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e02';
const wrongRejected = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e03';
const wrongSure = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e04';
const blocked = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e05';
const grabId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4f01';
const stamp = '2026-12-21T10:00:00.000Z';
const passkey = 'abcdef123456passkey';
const infoHash = 'b'.repeat(40);

const verdict = (audio: string[], confidence: number) => ({
  audioLanguages: audio,
  subtitleLanguages: [],
  confidence,
  decidingStage: 'release_name',
  reasons: ['the name says so'],
  signals: [],
  checkedAt: stamp,
});

const release = (id: string, releaseName: string, extra: object = {}) => ({
  id,
  titleId,
  parsed: { rawTitle: releaseName, title: 'Parsed Name', alternativeTitles: [] },
  releaseName,
  indexerId,
  detailsUrl: `https://tracker.example/details/1?passkey=${passkey}`,
  infoHash,
  sizeBytes: 4 * 1024 ** 3,
  seeders: 42,
  createdAt: stamp,
  ...extra,
});

const entry = (releaseId: string, extra: object = {}) => ({
  releaseId,
  score: 80,
  reasons: ['1080p'],
  meetsRequirements: true,
  qualityName: 'WEBDL-1080p',
  ...extra,
});

// What the API answers, plus title fields it should never have, in case one ever slips in.
const search = {
  id: searchId,
  titleId,
  status: 'done',
  title: 'Inceptionary Dreams',
  overview: 'A thief who steals corporate secrets',
  createdAt: stamp,
  indexers: [{ indexerId, name: 'My Torznab', status: 'done' }],
  entries: [entry(sure), entry(unsure), entry(wrongSure)],
  rejected: [
    { releaseId: wrongRejected, code: 'language', reason: 'German audio (95% sure): not English' },
    { releaseId: blocked, code: 'blocklisted', reason: 'on the blocklist' },
  ],
  releases: [
    release(sure, 'Show.2010.1080p.WEB-DL-GRP', {
      verdict: verdict(['en'], 0.9),
      languageMatch: 'match',
    }),
    release(unsure, 'Show.2010.1080p.WEB-DL-UNS', {
      verdict: verdict(['en'], 0.5),
      languageMatch: 'match',
    }),
    release(wrongRejected, 'Show.2010.German.1080p-DE'),
    release(wrongSure, 'Show.2010.1080p.WEB-DL-WRG', {
      verdict: verdict(['de'], 0.95),
      languageMatch: 'no_match',
    }),
    release(blocked, 'Show.2010.1080p.WEB-DL-BLK'),
  ],
};

interface Settings {
  autoGrab?: 'when_confident' | 'always_ask';
  cap?: number;
  grabFails?: Problem;
}

const fakeApi = ({ autoGrab = 'always_ask', cap = 10, grabFails }: Settings = {}) => {
  const grab = vi.fn(({ body }: { body: { releaseId: string } }) =>
    grabFails
      ? Promise.reject(new ApiError(grabFails))
      : Promise.resolve({
          id: grabId,
          titleId,
          releaseId: body.releaseId,
          infoHash,
          status: 'sent',
          createdAt: stamp,
          updatedAt: stamp,
        }),
  );
  const api = {
    search: { get: vi.fn(() => Promise.resolve(search)), grab },
    language: {
      getSettings: () =>
        Promise.resolve({
          libraryDefault: 'english_preferred',
          animeDefault: 'original_preferred',
          confidenceThreshold: 0.8,
        }),
    },
    ai: {
      getSettings: () =>
        Promise.resolve({ fallback: 'none', timeoutSeconds: 30, autoGrab, autoPickClosest: true }),
      getMcp: () => Promise.resolve({ hasToken: true, homeNetworkOnly: true, dailyGrabCap: cap }),
    },
  } as unknown as Client;
  return { api, grab };
};

const replies: unknown[] = [];
afterEach(() => {
  // Every answer and question of every test: no TMDB data, no secrets.
  for (const reply of replies.splice(0)) {
    expect(findTmdbData(reply)).toBeUndefined();
    const text = JSON.stringify(reply);
    for (const leak of [
      passkey,
      infoHash,
      'tracker.example',
      'Inceptionary',
      'A thief',
      'Parsed Name',
    ]) {
      expect(text).not.toContain(leak);
    }
  }
});

type Reply = {
  isError?: boolean;
  content?: { text: string }[];
  structuredContent?: Record<string, unknown>;
};

const run = async (
  api: Client,
  releaseId: string,
  answer?: Answer,
  cap = new GrabCap(),
): Promise<Reply> => {
  const tool = createGrabRelease(cap);
  if (!tool.input) throw new Error('no input');
  const reply = await tool.run(tool.input.parse({ searchId, releaseId }), {
    api,
    mcp: mcpWith(answer),
  });
  replies.push(reply);
  return reply as Reply;
};

const text = (reply: Reply) => reply.content?.map((item) => item.text).join('') ?? '';

describe('grab_release', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(createGrabRelease(), 'grab_release.ts');
    }).not.toThrow();
  });

  it('asks the user first by default, naming the release, and grabs nothing yet', async () => {
    const { api, grab } = fakeApi();
    const reply = await run(api, sure);
    expect(askedMessage(reply)).toBe(
      'Grab this release? Show.2010.1080p.WEB-DL-GRP (WEBDL-1080p, 4 GB, 42 seeders, from My ' +
        'Torznab). Language: audio en (90% sure). 10 of 10 MCP grabs are left today.',
    );
    expect(grab).not.toHaveBeenCalled();
  });

  it('grabs through the grab route once the user says yes', async () => {
    const { api, grab } = fakeApi();
    const cap = new GrabCap();
    const reply = await run(api, sure, yes, cap);
    expect(grab).toHaveBeenCalledWith(
      expect.objectContaining({ body: { searchId, releaseId: sure } }),
    );
    expect(reply.structuredContent).toEqual({
      grabbed: true,
      grabId,
      releaseId: sure,
      titleId,
      name: 'Show.2010.1080p.WEB-DL-GRP',
      status: 'sent',
      asked: true,
      grabsLeftToday: 9,
    });
    expect(cap.used()).toBe(1);
  });

  it.each<Answer>([
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { confirm: false } },
  ])('changes nothing when the answer is %j', async (answer) => {
    const { api, grab } = fakeApi();
    const cap = new GrabCap();
    const reply = await run(api, sure, answer, cap);
    expect(text(reply)).toMatch(/did not confirm/);
    expect(grab).not.toHaveBeenCalled();
    expect(cap.used()).toBe(0);
  });

  describe('with "grab when confident"', () => {
    it('grabs a sure, full match without asking', async () => {
      const { api, grab } = fakeApi({ autoGrab: 'when_confident' });
      const reply = await run(api, sure);
      expect(askedMessage(reply)).toBeUndefined();
      expect(grab).toHaveBeenCalledTimes(1);
      expect(reply.structuredContent).toMatchObject({ grabbed: true, asked: false });
    });

    it('still asks below the confidence threshold', async () => {
      const { api, grab } = fakeApi({ autoGrab: 'when_confident' });
      const reply = await run(api, unsure);
      expect(askedMessage(reply)).toMatch(/audio en \(50% sure\)/);
      expect(grab).not.toHaveBeenCalled();
    });
  });

  describe('the language gate', () => {
    it.each([
      [wrongRejected, /language gate: German audio \(95% sure\): not English/],
      [wrongSure, /language gate: it is the wrong language, audio de \(95% sure\)/],
      [blocked, /blocklist/],
    ])('refuses %s without asking', async (releaseId, why) => {
      const { api, grab } = fakeApi({ autoGrab: 'when_confident' });
      const reply = await run(api, releaseId, yes);
      expect(reply.isError).toBe(true);
      expect(text(reply)).toMatch(why);
      expect(grab).not.toHaveBeenCalled();
    });
  });

  describe('the daily cap', () => {
    it('stops at the cap, before asking', async () => {
      const { api, grab } = fakeApi({ cap: 2 });
      const cap = new GrabCap();
      await run(api, sure, yes, cap);
      await run(api, unsure, yes, cap);
      const third = await run(api, sure, undefined, cap);
      expect(third.isError).toBe(true);
      expect(text(third)).toMatch(/daily cap of 2 MCP grabs is reached/);
      expect(askedMessage(third)).toBeUndefined();
      expect(grab).toHaveBeenCalledTimes(2);
    });

    it('is checked again after the user answers', async () => {
      const { api, grab } = fakeApi({ cap: 1 });
      const cap = new GrabCap();
      const asked = await run(api, sure, undefined, cap);
      expect(askedMessage(asked)).toMatch(/1 of 1 MCP grabs are left today/);
      // Another grab uses the last one while the person reads the question.
      cap.take(1);
      const reply = await run(api, sure, yes, cap);
      expect(reply.isError).toBe(true);
      expect(grab).not.toHaveBeenCalled();
    });

    it('turns MCP grabs off at 0', async () => {
      const { api, grab } = fakeApi({ cap: 0, autoGrab: 'when_confident' });
      const reply = await run(api, sure, yes);
      expect(text(reply)).toMatch(/grabs through MCP are off/);
      expect(grab).not.toHaveBeenCalled();
    });
  });

  describe('a refused grab', () => {
    it('says the VPN check failed, gives the grab back, and does not throw', async () => {
      const { api } = fakeApi({
        grabFails: {
          type: problemTypes.vpnCheckFailed,
          title: 'Conflict',
          status: 409,
          detail: 'qBittorrent is not bound to wg0',
        },
      });
      const cap = new GrabCap();
      const reply = await run(api, sure, yes, cap);
      expect(reply.isError).toBe(true);
      expect(text(reply)).toBe(
        'Not grabbed: the VPN check failed. qBittorrent is not bound to wg0',
      );
      expect(cap.used()).toBe(0);
    });

    it('keeps links and keys out of the error', async () => {
      const { api } = fakeApi({
        grabFails: {
          type: 'about:blank',
          title: 'Bad Gateway',
          status: 502,
          detail: `GET https://tracker.example/dl/1?passkey=${passkey} failed`,
        },
      });
      const reply = await run(api, sure, yes);
      expect(text(reply)).toBe(
        'Not grabbed: the indexer or the download client did not answer. GET [link] failed',
      );
    });

    it('answers a search that is gone', async () => {
      const { api } = fakeApi();
      vi.mocked(api.search.get).mockRejectedValueOnce(
        new ApiError({ type: 'about:blank', title: 'Not Found', status: 404 }),
      );
      const reply = await run(api, sure, yes);
      expect(text(reply)).toMatch(/No such search/);
      const missing = await run(api, '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4eff', yes);
      expect(text(missing)).toMatch(/not in that search/);
    });
  });
});

describe('grab_release over MCP', () => {
  let close: (() => Promise<unknown>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('asks the person through elicitation, and grabs on yes', async () => {
    const { api, grab } = fakeApi();
    const asked: string[] = [];
    const session = await connect([createGrabRelease(new GrabCap())], api, 'modern', (message) => {
      asked.push(message);
      return yes;
    });
    close = session.close;
    const result = await session.client.callTool({
      name: 'grab_release',
      arguments: { searchId, releaseId: sure },
    });
    replies.push(result, asked);
    expect(asked).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({ grabbed: true, asked: true });
    expect(grab).toHaveBeenCalledTimes(1);
    expect(session.errors).toEqual([]);
  });

  it('grabs nothing for a client that cannot ask the person', async () => {
    const { api, grab } = fakeApi();
    const session = await connect([createGrabRelease(new GrabCap())], api, 'modern');
    close = session.close;
    await expect(
      session.client.callTool({ name: 'grab_release', arguments: { searchId, releaseId: sure } }),
    ).rejects.toThrow(/elicitation/);
    expect(grab).not.toHaveBeenCalled();
  });

  it('grabs nothing for a 2025 client, which stateless HTTP cannot ask', async () => {
    const { api, grab } = fakeApi();
    const session = await connect([createGrabRelease(new GrabCap())], api, 'legacy', () => yes);
    close = session.close;
    const result = await session.client.callTool({
      name: 'grab_release',
      arguments: { searchId, releaseId: sure },
    });
    expect(result.isError).toBe(true);
    expect(grab).not.toHaveBeenCalled();
  });
});
