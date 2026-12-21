import type { Client } from '@arrhub/contracts/client';
import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { checkTool } from '../registry/load.js';
import tool, { scrubText } from './explain_release.js';

const mcp = { mcpReq: { signal: new AbortController().signal } } as unknown as ServerContext;

const parse = (value: object) => {
  if (!tool.input) throw new Error('The tool takes no input');
  return tool.input.parse(value);
};

const titleId = '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const searchId = '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8e9f02';
const indexerId = '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8e9f03';
const shortlisted = '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8eaa01';
const rejected = '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8eaa02';
const stamp = '2026-12-21T10:00:00.000Z';

const signal = (stage: string, audio: string[], confidence: number, evidence?: string) => ({
  stage,
  audioLanguages: audio,
  subtitleLanguages: [],
  confidence,
  reasons: [`${stage} says ${audio.join(' and ')}`],
  ...(evidence !== undefined && { evidence }),
  checkedAt: stamp,
});

const verdict = {
  audioLanguages: ['en', 'ja'],
  subtitleLanguages: ['en'],
  confidence: 0.8,
  decidingStage: 'file_list',
  reasons: ['The torrent holds English and Japanese audio'],
  signals: [
    signal('release_name', ['ja'], 0.4, 'Dual-Audio'),
    signal('indexer_metadata', ['en', 'ja'], 0.7, 'Audio #1: English\nAudio #2: Japanese'),
    signal('file_list', ['en', 'ja'], 0.8, 'Show S01/Audio/English.mka\nShow S01/Subs/eng.srt'),
  ],
  checkedAt: stamp,
};

const parsed = {
  rawTitle: 'Show.S01.1080p.BluRay.Dual-Audio.x265-GRP',
  title: 'Parsed Show Title',
  alternativeTitles: ['Parsed Alt Name'],
  year: 2019,
  seasons: [1],
  episodes: [],
  absoluteEpisodes: [],
  complete: true,
  resolution: 1080,
  source: 'bluray',
  codec: 'x265',
  releaseGroup: 'GRP',
  audioLanguages: ['en', 'ja'],
  subtitleLanguages: [],
  languageTokens: ['Dual-Audio'],
  proper: false,
  repack: false,
};

const search = {
  id: searchId,
  titleId,
  status: 'done',
  // Title fields the search API never gives, in case one slips in.
  title: 'Inceptionary Dreams',
  overview: 'A thief who steals corporate secrets',
  createdAt: stamp,
  indexers: [],
  entries: [
    {
      releaseId: shortlisted,
      score: 71.04,
      reasons: ['1080p BluRay', 'Dual audio'],
      verdict,
      meetsRequirements: true,
      qualityName: 'Bluray-1080p',
    },
  ],
  rejected: [{ releaseId: rejected, code: 'too_big', reason: '12 GB, over the 10 GB limit' }],
  releases: [
    {
      id: shortlisted,
      titleId,
      parsed,
      releaseName: parsed.rawTitle,
      indexerId,
      detailsUrl: 'https://tracker.example/t/1?passkey=abc123',
      sizeBytes: 3 * 1024 ** 3,
      seeders: 9,
      verdict,
      languageMatch: 'match',
      createdAt: stamp,
    },
    {
      id: rejected,
      titleId,
      parsed: { ...parsed, rawTitle: 'Show.S01.2160p-BIG' },
      releaseName: 'Show.S01.2160p-BIG',
      indexerId,
      sizeBytes: 12 * 1024 ** 3,
      createdAt: stamp,
    },
  ],
  pick: {
    id: '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8ebb01',
    titleId,
    releaseId: shortlisted,
    reason: 'Best score with English audio',
    pickedBy: 'rules',
    createdAt: stamp,
  },
};

const api = {
  search: { get: vi.fn(() => Promise.resolve(search)) },
} as unknown as Client;

const run = async (input: object) => {
  const reply = await tool.run(parse({ searchId, ...input }), { api, mcp });
  return reply as {
    structuredContent: Record<string, unknown>;
    isError?: boolean;
  };
};

describe('explain_release', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'explain_release.ts');
    }).not.toThrow();
  });

  it('gives every signal behind a shortlisted release', async () => {
    const { structuredContent } = await run({ releaseId: shortlisted });
    expect(structuredContent).toEqual({
      searchId,
      id: shortlisted,
      name: 'Show.S01.1080p.BluRay.Dual-Audio.x265-GRP',
      indexerId,
      gb: 3,
      seeds: 9,
      parsed: {
        group: 'GRP',
        res: 1080,
        source: 'bluray',
        codec: 'x265',
        seasons: [1],
        langWords: ['Dual-Audio'],
        audio: ['en', 'ja'],
        subs: [],
      },
      shortlisted: {
        rank: 1,
        score: 71,
        meets: true,
        quality: 'Bluray-1080p',
        why: ['1080p BluRay', 'Dual audio'],
      },
      picked: { by: 'rules', why: 'Best score with English audio' },
      match: 'match',
      verdict: {
        audio: ['en', 'ja'],
        subs: ['en'],
        conf: 0.8,
        stage: 'file_list',
        why: ['The torrent holds English and Japanese audio'],
      },
      signals: [
        {
          stage: 'release_name',
          audio: ['ja'],
          subs: [],
          conf: 0.4,
          why: ['release_name says ja'],
          ev: 'Dual-Audio',
        },
        {
          stage: 'indexer_metadata',
          audio: ['en', 'ja'],
          subs: [],
          conf: 0.7,
          why: ['indexer_metadata says en and ja'],
          ev: 'Audio #1: English\nAudio #2: Japanese',
        },
        {
          stage: 'file_list',
          audio: ['en', 'ja'],
          subs: [],
          conf: 0.8,
          why: ['file_list says en and ja'],
          ev: 'Show S01/Audio/English.mka\nShow S01/Subs/eng.srt',
        },
      ],
      disagree: ['release_name'],
    });
  });

  it('says why a release was rejected, and that it was not judged', async () => {
    const { structuredContent } = await run({ releaseId: rejected, fileList: true });
    expect(structuredContent.rejected).toEqual({
      code: 'too_big',
      why: '12 GB, over the 10 GB limit',
    });
    expect(structuredContent.signals).toEqual([]);
    expect(structuredContent.notes).toEqual([
      'Its language has not been judged yet.',
      'The file list can only be checked when grabbing for now, so this is the stored verdict.',
    ]);
  });

  it('sends no title fields, links, keys or parsed names', async () => {
    for (const releaseId of [shortlisted, rejected]) {
      const reply = await run({ releaseId });
      const text = JSON.stringify(reply);
      expect(findTmdbData(reply)).toBeUndefined();
      for (const leak of [
        'Inceptionary Dreams',
        'A thief',
        'Parsed Show Title',
        'Parsed Alt Name',
        'passkey',
        'https://',
      ]) {
        expect(text).not.toContain(leak);
      }
    }
  });

  it('answers an error for a release the search does not have', async () => {
    const reply = await run({ releaseId: '2d3e4f5a-1b2c-4d3e-8f4a-5b6c7d8ecc01' });
    expect(reply.isError).toBe(true);
  });
});

describe('scrubText', () => {
  it('takes out links, keys, paths on this server and the names it is given', () => {
    expect(scrubText('fetch https://x.example/api?apikey=abc failed')).toBe('fetch [link] failed');
    expect(scrubText('rejected: passkey=abc123 token: xyz')).toBe(
      'rejected: passkey=[hidden] token=[hidden]',
    );
    expect(scrubText('could not move /data/downloads/Film (2010)/a.mkv')).toBe(
      'could not move [path]',
    );
    expect(scrubText('no space on D:\\Media\\Films\\a.mkv')).toBe('no space on [path]');
    expect(scrubText('no access to \\\\nas\\media\\a.mkv')).toBe('no access to [path]');
    expect(scrubText('Show S01/Subs/eng.srt and 5/10 done')).toBe(
      'Show S01/Subs/eng.srt and 5/10 done',
    );
    expect(scrubText('Inceptionary Dreams failed to import', ['inceptionary dreams'])).toBe(
      '[title] failed to import',
    );
    expect(scrubText('x'.repeat(50), [], 10)).toHaveLength(10);
  });
});
