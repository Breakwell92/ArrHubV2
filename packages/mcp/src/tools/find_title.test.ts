import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connect, mcpWith } from '../guards/testing.js';
import { checkTool } from '../registry/load.js';
import { checkOutput } from '../registry/output.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import tool, { FindTitleOutput } from './find_title.js';

const owned = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';
const wanted = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d02';

// What TMDB would say of the films. A server that forgot itself and sent it along must not get
// it past the tool.
const tmdbLeak = {
  title: 'Heatwave Heist',
  year: 1987,
  overview: 'A crew plans one last job',
  externalIds: { tmdb: '9876543', imdb: 'tt7654321' },
  posterUrl: '/api/images/tmdb-poster',
};

const fakeApi = ({
  films = [
    { handle: 'cand_AAAAAAAAAAAAAAAAAAAAAA', mediaType: 'film', state: 'owned', titleId: owned },
    { handle: 'cand_BBBBBBBBBBBBBBBBBBBBBB', mediaType: 'film', state: 'new' },
  ],
  series = [
    {
      handle: 'cand_CCCCCCCCCCCCCCCCCCCCCC',
      mediaType: 'series',
      state: 'wanted',
      titleId: wanted,
    },
  ],
  anime = [
    {
      anilistId: '47',
      name: 'Akira',
      year: 1988,
      format: 'movie',
      genres: ['Action'],
      state: 'new',
    },
  ],
  fail,
}: {
  films?: object[];
  series?: object[];
  anime?: object[];
  fail?: 'film' | 'anime';
} = {}) => {
  const findCandidates = vi.fn(({ body }: { body: { mediaType: string } }) => {
    if (fail === body.mediaType) {
      return Promise.reject(
        new ApiError({ type: 'about:blank', title: 'TMDB said Heatwave Heist', status: 502 }),
      );
    }
    const list = body.mediaType === 'film' ? films : series;
    return Promise.resolve({ candidates: list.map((item) => ({ ...item, ...tmdbLeak })) });
  });
  const animeSearch = vi.fn(() =>
    fail === 'anime'
      ? Promise.reject(new ApiError({ type: 'about:blank', title: 'down', status: 502 }))
      : Promise.resolve({ items: anime }),
  );
  const api = { discovery: { findCandidates, anime: animeSearch } } as unknown as Client;
  return { api, findCandidates, animeSearch };
};

const replies: unknown[] = [];
afterEach(() => {
  for (const reply of replies.splice(0)) {
    expect(findTmdbData(reply)).toBeUndefined();
    expect(checkOutput(FindTitleOutput, reply)).toBeUndefined();
    const text = JSON.stringify(reply);
    for (const leak of ['Heatwave', 'A crew', '9876543', 'tt7654321', 'tmdb-poster', '1987']) {
      expect(text).not.toContain(leak);
    }
  }
});

type Reply = { isError?: boolean; structuredContent?: Record<string, unknown> };

const run = async (api: Client, input: object) => {
  if (!tool.input) throw new Error('no input');
  const reply = await tool.run(tool.input.parse(input), { api, mcp: mcpWith() });
  replies.push(reply);
  return reply as Reply;
};

describe('find_title', () => {
  it('passes the loader checks, with tmdb-handles and a sound output', () => {
    expect(() => {
      checkTool(tool, 'find_title.ts');
    }).not.toThrow();
    expect(tool.sources).toContain('tmdb-handles');
  });

  it('gives films and series as handles only, each owned, wanted or new', async () => {
    const { api, findCandidates, animeSearch } = fakeApi();
    const reply = await run(api, {
      query: 'that heist film',
      year: 1995,
      mediaType: ['film', 'series'],
    });
    expect(reply.structuredContent).toEqual({
      anime: [],
      candidates: [
        { handle: 'cand_AAAAAAAAAAAAAAAAAAAAAA', type: 'film', state: 'owned', titleId: owned },
        { handle: 'cand_BBBBBBBBBBBBBBBBBBBBBB', type: 'film', state: 'new' },
        { handle: 'cand_CCCCCCCCCCCCCCCCCCCCCC', type: 'series', state: 'wanted', titleId: wanted },
      ],
      notes: [expect.stringContaining('the app shows the user the name of each handle')],
    });
    // The user's own words go to the server's search, with the year as a person types it.
    expect(findCandidates).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { query: 'that heist film 1995', mediaType: 'film', limit: 5 },
      }),
    );
    expect(animeSearch).not.toHaveBeenCalled();
  });

  it('gives anime with their AniList name, year, format and id', async () => {
    const { api, findCandidates, animeSearch } = fakeApi();
    const reply = await run(api, { query: 'Akira', mediaType: ['anime'], limit: 3 });
    expect(reply.structuredContent).toEqual({
      anime: [
        {
          anilistId: '47',
          name: 'Akira',
          nameFrom: 'anilist',
          year: 1988,
          format: 'movie',
          state: 'new',
        },
      ],
      candidates: [],
      notes: [],
    });
    expect(animeSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: { search: 'Akira', sort: 'match', limit: 3 } }),
    );
    expect(findCandidates).not.toHaveBeenCalled();
  });

  it('looks in every kind unless told, and says which search failed in its own words', async () => {
    const { api } = fakeApi({ fail: 'film' });
    const reply = await run(api, { query: 'Akira' });
    const answer = reply.structuredContent as {
      anime: unknown[];
      candidates: unknown[];
      notes: string[];
    };
    expect(answer.anime).toHaveLength(1);
    expect(answer.candidates).toHaveLength(1);
    expect(answer.notes).toContain('The film search did not answer. Try again later.');
  });

  it('says when nothing was found', async () => {
    const { api } = fakeApi({ films: [], series: [], anime: [] });
    const reply = await run(api, { query: 'nothing like it' });
    expect(reply.structuredContent).toEqual({
      anime: [],
      candidates: [],
      notes: ['Nothing was found. Ask the user for another name or the year.'],
    });
  });

  it('reaches a real MCP client with handles only', async () => {
    const { api } = fakeApi();
    const { client, errors, close } = await connect([tool], api, 'modern');
    try {
      const result = await client.callTool({ name: 'find_title', arguments: { query: 'heist' } });
      replies.push(result);
      expect(result.isError).toBeFalsy();
      expect(errors).toEqual([]);
    } finally {
      await close();
    }
  });
});
