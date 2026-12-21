import type { Client } from '@arrhub/contracts/client';
import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { checkTool } from '../registry/load.js';
import tool from './search_releases.js';

const mcp = { mcpReq: { signal: new AbortController().signal } } as unknown as ServerContext;

const parse = (value: object) => {
  if (!tool.input) throw new Error('The tool takes no input');
  return tool.input.parse(value);
};

const titleId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';
const searchId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d02';
const indexerId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d03';
const good = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e01';
const other = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e02';
const wrong = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e03';
const stamp = '2026-12-21T10:00:00.000Z';

const verdict = {
  audioLanguages: ['en', 'ja'],
  subtitleLanguages: ['en'],
  confidence: 0.857,
  decidingStage: 'indexer_metadata',
  reasons: ['Dual-Audio in the name', 'The details page lists English audio', 'third', 'fourth'],
  signals: [],
  checkedAt: stamp,
};

const parsed = (rawTitle: string, title: string) => ({
  rawTitle,
  title,
  alternativeTitles: ['Parsed Alt Name'],
  seasons: [],
  episodes: [],
  absoluteEpisodes: [],
  complete: false,
  audioLanguages: ['en', 'ja'],
  subtitleLanguages: [],
  languageTokens: ['Dual-Audio'],
  proper: false,
  repack: false,
});

const release = (id: string, releaseName: string, extra: object = {}) => ({
  id,
  titleId,
  parsed: parsed(releaseName, releaseName.split('.')[0] ?? releaseName),
  releaseName,
  indexerId,
  detailsUrl: 'https://tracker.example/details/1?passkey=abcdef123456',
  infoHash: 'a'.repeat(40),
  sizeBytes: 4 * 1024 ** 3,
  seeders: 42,
  createdAt: stamp,
  ...extra,
});

// What the API answers, plus title fields it should never have, in case one ever slips in.
const searchAt = (status: 'running' | 'done') => ({
  id: searchId,
  titleId,
  status,
  title: 'Inceptionary Dreams',
  overview: 'A thief who steals corporate secrets',
  createdAt: stamp,
  indexers: [
    { indexerId, name: 'My Torznab', status: 'done' },
    {
      indexerId: '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d04',
      name: 'Other',
      status: 'failed',
      error: 'GET https://other.example/api?apikey=SECRETKEY123&t=search failed: 500',
    },
  ],
  entries:
    status === 'running'
      ? []
      : [
          {
            releaseId: good,
            score: 87.25,
            reasons: ['1080p WEB-DL', 'English audio'],
            verdict,
            meetsRequirements: true,
            qualityName: 'WEBDL-1080p',
            sizeBytes: 4 * 1024 ** 3,
            seeders: 42,
          },
          { releaseId: other, score: 50, reasons: ['720p'], meetsRequirements: false },
        ],
  rejected:
    status === 'running'
      ? []
      : [{ releaseId: wrong, code: 'wrong_title', reason: 'a different title: Some Other Film' }],
  releases:
    status === 'running'
      ? []
      : [
          release(good, 'Show.Name.2010.1080p.WEB-DL.Dual-Audio-GRP', {
            verdict,
            languageMatch: 'match',
          }),
          release(other, 'Show.Name.2010.720p.HDTV-XYZ'),
          release(wrong, 'Some.Other.Film.2010.1080p-ABC'),
        ],
  ...(status === 'done' && {
    pick: {
      id: '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4f01',
      titleId,
      releaseId: good,
      shortlistId: searchId,
      reason: 'The top rule score, 87 of 100. Language: English and Japanese audio',
      pickedBy: 'ai',
      confidence: 0.912,
      createdAt: stamp,
    },
  }),
});

const fakeApi = (states: ('running' | 'done')[]) => {
  const [first = 'done', ...rest] = states;
  const start = vi.fn(() => Promise.resolve(searchAt(first)));
  const get = vi.fn(() => Promise.resolve(searchAt(rest.shift() ?? 'done')));
  return { api: { search: { start, get } } as unknown as Client, start, get };
};

type Answer = {
  done: boolean;
  shortlist: Record<string, unknown>[];
  rejected: { total: number; items: unknown[] };
  pick?: unknown;
  indexers: { error?: string }[];
};

const run = async (api: Client, input: object) => {
  const reply = await tool.run(parse(input), { api, mcp });
  return reply as { structuredContent: Answer; isError?: boolean; content: { text: string }[] };
};

describe('search_releases', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'search_releases.ts');
    }).not.toThrow();
  });

  it('starts a search, waits for it, and answers with the shortlist, pick and rejections', async () => {
    const { api, start, get } = fakeApi(['running', 'done']);
    const { structuredContent } = await run(api, { titleId, waitSeconds: 5 });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ body: { titleId } }));
    expect(get).toHaveBeenCalledTimes(1);
    expect(structuredContent.done).toBe(true);
    expect(structuredContent.pick).toEqual({
      id: good,
      by: 'ai',
      why: 'The top rule score, 87 of 100. Language: English and Japanese audio',
      conf: 0.91,
    });
    expect(structuredContent.shortlist[0]).toEqual({
      id: good,
      name: 'Show.Name.2010.1080p.WEB-DL.Dual-Audio-GRP',
      score: 87.3,
      meets: true,
      quality: 'WEBDL-1080p',
      gb: 4,
      seeds: 42,
      indexerId,
      match: 'match',
      lang: {
        audio: ['en', 'ja'],
        subs: ['en'],
        conf: 0.86,
        stage: 'indexer_metadata',
        why: ['Dual-Audio in the name', 'The details page lists English audio'],
      },
      why: ['1080p WEB-DL', 'English audio'],
    });
    expect(structuredContent.rejected).toEqual({
      total: 1,
      items: [
        {
          id: wrong,
          name: 'Some.Other.Film.2010.1080p-ABC',
          code: 'wrong_title',
          why: 'a different title: Some Other Film',
        },
      ],
    });
  });

  it('sends no title fields, links, keys or parsed names', async () => {
    const { api } = fakeApi(['done']);
    const reply = await run(api, { titleId });
    const text = JSON.stringify(reply);
    expect(findTmdbData(reply)).toBeUndefined();
    for (const leak of [
      'Inceptionary Dreams',
      'A thief',
      'passkey',
      'abcdef123456',
      'SECRETKEY123',
      'https://',
      'Parsed Alt Name',
      'a'.repeat(40),
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(reply.structuredContent.indexers[1]?.error).toBe('GET [link] failed: 500');
  });

  it('answers what it has when the wait runs out, and looks again by searchId', async () => {
    const first = fakeApi(['running']);
    const early = await run(first.api, { titleId, waitSeconds: 0 });
    expect(early.structuredContent.done).toBe(false);
    expect(early.structuredContent.shortlist).toEqual([]);

    const again = fakeApi(['done']);
    const later = await run(again.api, { searchId, waitSeconds: 0 });
    expect(again.start).not.toHaveBeenCalled();
    expect(again.get).toHaveBeenCalledWith(expect.objectContaining({ params: { searchId } }));
    expect(later.structuredContent.done).toBe(true);
  });

  it('limits the rejected list', async () => {
    const { api } = fakeApi(['done']);
    const { structuredContent } = await run(api, { titleId, rejectedLimit: 0 });
    expect(structuredContent.rejected).toEqual({ total: 1, items: [] });
  });

  it('needs a title or a search', async () => {
    const { api } = fakeApi(['done']);
    const reply = await run(api, {});
    expect(reply.isError).toBe(true);
  });
});
