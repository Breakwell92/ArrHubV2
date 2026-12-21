import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mcpWith } from '../guards/testing.js';
import { checkTool } from '../registry/load.js';
import { checkOutput } from '../registry/output.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import tool, { animeOnlyNote, notAnimeNote, SuggestTitlesOutput } from './suggest_titles.js';

const owned = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';

const anime = [
  {
    anilistId: '43',
    name: 'Ghost in the Shell',
    year: 1995,
    format: 'movie',
    genres: ['Sci-Fi'],
    state: 'owned',
    titleId: owned,
  },
  {
    anilistId: '1',
    name: 'Cowboy Bebop',
    year: 1998,
    format: 'tv',
    genres: ['Action', 'Sci-Fi'],
    state: 'wanted',
    titleId: '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d02',
  },
  {
    anilistId: '437',
    name: 'Perfect Blue',
    year: 1997,
    format: 'movie',
    genres: ['Psychological'],
    state: 'new',
  },
];

const fakeApi = (
  answer: object | ApiError = { like: { anilistId: '47', name: 'Akira' }, items: anime },
) => {
  const search = vi.fn(() =>
    answer instanceof ApiError ? Promise.reject(answer) : Promise.resolve(answer),
  );
  const findCandidates = vi.fn();
  const api = { discovery: { anime: search, findCandidates } } as unknown as Client;
  return { api, search, findCandidates };
};

const replies: unknown[] = [];
afterEach(() => {
  for (const reply of replies.splice(0)) {
    expect(findTmdbData(reply)).toBeUndefined();
    expect(checkOutput(SuggestTitlesOutput, reply)).toBeUndefined();
  }
});

type Reply = {
  isError?: boolean;
  content?: { text: string }[];
  structuredContent?: Record<string, unknown>;
};

const run = async (api: Client, input: object) => {
  if (!tool.input) throw new Error('no input');
  const reply = await tool.run(tool.input.parse(input), { api, mcp: mcpWith() });
  replies.push(reply);
  return reply as Reply;
};

describe('suggest_titles', () => {
  it('passes the loader checks, and never uses TMDB', () => {
    expect(() => {
      checkTool(tool, 'suggest_titles.ts');
    }).not.toThrow();
    expect(tool.sources).not.toContain('tmdb-handles');
  });

  it('suggests anime from AniList by the filters, each owned, wanted or new', async () => {
    const { api, search } = fakeApi();
    const reply = await run(api, {
      prompt: '90s anime films like Akira',
      like: 'Akira',
      formats: ['movie'],
      yearFrom: 1990,
      yearTo: 1999,
    });
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { like: 'Akira', formats: ['movie'], yearFrom: 1990, yearTo: 1999, limit: 10 },
      }),
    );
    expect(reply.structuredContent).toEqual({
      items: [
        {
          anilistId: '43',
          name: 'Ghost in the Shell',
          nameFrom: 'anilist',
          year: 1995,
          format: 'movie',
          genres: ['Sci-Fi'],
          state: 'owned',
          titleId: owned,
        },
        expect.objectContaining({ anilistId: '1', state: 'wanted' }),
        expect.objectContaining({ anilistId: '437', state: 'new' }),
      ],
      like: { anilistId: '47', name: 'Akira' },
      note: animeOnlyNote,
    });
  });

  it('leaves out anime in the library when asked', async () => {
    const { api } = fakeApi();
    const reply = await run(api, { prompt: 'something new', onlyNew: true, limit: 5 });
    expect(
      (reply.structuredContent?.['items'] as { anilistId: string }[]).map(
        ({ anilistId }) => anilistId,
      ),
    ).toEqual(['437']);
  });

  it('says plainly that it cannot suggest films or series, and asks nothing', async () => {
    const { api, search, findCandidates } = fakeApi();
    for (const mediaType of ['film', 'series']) {
      const reply = await run(api, { prompt: '90s heist films', mediaType });
      expect(reply.structuredContent).toEqual({ items: [], note: notAnimeNote });
    }
    expect(notAnimeNote).toContain('cannot suggest films or series');
    expect(search).not.toHaveBeenCalled();
    expect(findCandidates).not.toHaveBeenCalled();
  });

  it('says when the anime to be like was not found, or nothing matched', async () => {
    const missing = await run(fakeApi({ items: [] }).api, { prompt: 'like Zzz', like: 'Zzz' });
    expect(missing.structuredContent?.['note']).toMatch(/^AniList has no anime by that name/);
    const none = await run(fakeApi({ items: [] }).api, { prompt: 'x', genres: ['Mecha'] });
    expect(none.structuredContent?.['note']).toMatch(/^Nothing matched/);
  });

  it('answers failures in its own words', async () => {
    const down = new ApiError({ type: 'about:blank', title: 'AniList is down', status: 502 });
    const reply = await run(fakeApi(down).api, { prompt: 'x' });
    expect(reply).toMatchObject({
      isError: true,
      content: [{ text: 'AniList did not answer. Try again later.' }],
    });
    const swapped = await run(fakeApi().api, { prompt: 'x', yearFrom: 2000, yearTo: 1990 });
    expect(swapped.isError).toBe(true);
  });
});
