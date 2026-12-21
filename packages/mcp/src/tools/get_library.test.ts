import type { Client } from '@arrhub/contracts/client';
import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { checkTool } from '../registry/load.js';
import tool from './get_library.js';

const mcp = { mcpReq: { signal: new AbortController().signal } } as unknown as ServerContext;

const parse = (value: object) => {
  if (!tool.input) throw new Error('The tool takes no input');
  return tool.input.parse(value);
};

const filmId = '0b9a6c1e-35e5-4c55-8d51-6f1bb4e1a001';
const animeId = '0b9a6c1e-35e5-4c55-8d51-6f1bb4e1a002';

// What TMDB gives the film. None of it may reach the answer.
const tmdb = {
  title: 'Inceptionary Dreams',
  originalTitle: 'Le Rêve Inceptionnaire',
  overview: 'A thief who steals corporate secrets through dream-sharing technology',
  alternativeTitles: ['Dream Heist Origins'],
  posterUrl: '/api/images/poster/1.jpg',
  backdropUrl: '/api/images/backdrop/1.jpg',
};
const stamp = '2026-12-20T10:00:00.000Z';

const verdict = (audio: string[], confidence: number) => ({
  audioLanguages: audio,
  subtitleLanguages: ['en'],
  confidence,
  decidingStage: 'downloaded_file_check',
  reasons: ['ffprobe found the tracks'],
  signals: [],
  checkedAt: stamp,
});

const film = {
  id: filmId,
  mediaType: 'film',
  ...tmdb,
  year: 2010,
  runtimeMinutes: 148,
  originalLanguage: 'en',
  externalIds: { tmdb: '27205', imdb: 'tt1375666' },
  monitored: true,
  waitForMatch: false,
  rootFolder: '/data/films',
  status: 'downloaded',
  createdAt: stamp,
  updatedAt: stamp,
};
const anime = {
  id: animeId,
  mediaType: 'anime',
  title: 'Frieren: Beyond Journey’s End',
  alternativeTitles: ['Sousou no Frieren'],
  overview: 'An elf mage outlives her party',
  externalIds: { anilist: '154587', tmdb: '209867' },
  monitored: true,
  waitForMatch: false,
  languagePreference: 'original_preferred',
  status: 'wanted',
  createdAt: stamp,
  updatedAt: stamp,
};
const details = {
  [filmId]: {
    ...film,
    seasons: [],
    episodes: [],
    files: [
      {
        id: '0b9a6c1e-35e5-4c55-8d51-6f1bb4e1b001',
        titleId: filmId,
        episodeIds: [],
        path: '/data/films/Inceptionary Dreams (2010)/Inceptionary Dreams (2010).mkv',
        sizeBytes: 9_000_000_000,
        verdict: verdict(['en', 'fr'], 0.9),
        addedAt: stamp,
      },
      {
        id: '0b9a6c1e-35e5-4c55-8d51-6f1bb4e1b002',
        titleId: filmId,
        episodeIds: [],
        path: '/data/films/Inceptionary Dreams (2010)/extra.mkv',
        sizeBytes: 1000,
        verdict: verdict(['en'], 0.55),
        addedAt: stamp,
      },
    ],
  },
  [animeId]: { ...anime, seasons: [], episodes: [], files: [] },
};

const fakeApi = () => {
  const list = vi.fn(() => Promise.resolve({ items: [film, anime], total: 7 }));
  const get = vi.fn(({ params }: { params: { titleId: keyof typeof details } }) =>
    Promise.resolve(details[params.titleId]),
  );
  const getSettings = vi.fn(() =>
    Promise.resolve({
      libraryDefault: 'english_preferred',
      animeDefault: 'english_preferred',
      confidenceThreshold: 0.7,
    }),
  );
  const api = { library: { list, get }, language: { getSettings } } as unknown as Client;
  return { api, list };
};

const run = async (api: Client, input: object = {}) => {
  const reply = await tool.run(parse(input), { api, mcp });
  return reply as { structuredContent: { total: number; items: Record<string, unknown>[] } };
};

describe('get_library', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'get_library.ts');
    }).not.toThrow();
  });

  it('lists titles by id, with their status and language', async () => {
    const { api } = fakeApi();
    const { structuredContent } = await run(api);
    expect(structuredContent).toEqual({
      total: 7,
      page: 1,
      items: [
        {
          id: filmId,
          type: 'film',
          status: 'downloaded',
          monitored: true,
          lang: {
            pref: 'english_preferred',
            prefFrom: 'default',
            files: 2,
            checked: 2,
            audio: ['en', 'fr'],
            subs: ['en'],
            minConf: 0.55,
          },
        },
        {
          id: animeId,
          type: 'anime',
          status: 'wanted',
          monitored: true,
          name: 'Frieren: Beyond Journey’s End',
          nameFrom: 'anilist',
          lang: {
            pref: 'original_preferred',
            prefFrom: 'title',
            files: 0,
            checked: 0,
            audio: [],
            subs: [],
          },
        },
      ],
    });
  });

  it('never sends what TMDB gave, nor a path', async () => {
    const { api } = fakeApi();
    const reply = await run(api);
    const text = JSON.stringify(reply);
    expect(findTmdbData(reply)).toBeUndefined();
    for (const value of [...Object.values(tmdb).flat(), 'Sousou no Frieren', '27205', '2010']) {
      expect(text).not.toContain(value);
    }
    expect(text).not.toContain('An elf mage');
    expect(text).not.toContain('/data/');
  });

  it('filters, pages and sorts newest first, never by TMDB name', async () => {
    const { api, list } = fakeApi();
    await run(api, { mediaType: ['film'], status: ['wanted', 'missing'], page: 2, limit: 5 });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          page: 2,
          pageSize: 5,
          sort: '-createdAt',
          mediaType: ['film'],
          status: ['wanted', 'missing'],
        },
      }),
    );
  });

  it('caps the page size', () => {
    expect(() => parse({ limit: 500 })).toThrow();
  });
});
