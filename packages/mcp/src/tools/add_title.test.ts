import { problemTypes } from '@arrhub/contracts';
import type { Problem } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askedMessage, connect, mcpWith, yes } from '../guards/testing.js';
import type { Answer } from '../guards/testing.js';
import { checkTool } from '../registry/load.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import tool from './add_title.js';

const titleId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';
const hd = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4a01';
const uhd = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4a02';
const stamp = '2026-12-21T10:00:00.000Z';

const profile = (id: string, name: string) => ({
  id,
  name,
  allowedQualities: ['WEBDL-1080p'],
  sizeLimits: [],
  allowUpgrades: true,
  createdAt: stamp,
  updatedAt: stamp,
});

// What the server answers once it looked the title up: TMDB's name, overview and images.
const detail = (mediaType: string, extra: object = {}) => ({
  id: titleId,
  mediaType,
  title: 'Inceptionary Dreams',
  year: 2010,
  overview: 'A thief who steals corporate secrets',
  posterUrl: '/api/images/abc',
  alternativeTitles: ['Dream Heist'],
  externalIds: { tmdb: '27205', imdb: 'tt1375666' },
  monitored: true,
  waitForMatch: false,
  rootFolder: '/media/films/Inceptionary Dreams (2010)',
  qualityProfileId: uhd,
  languagePreference: 'english_required',
  status: 'wanted',
  seasons: [],
  episodes: [],
  files: [],
  createdAt: stamp,
  updatedAt: stamp,
  ...extra,
});

const fakeApi = (answer: object | Problem = detail('film')) => {
  const add = vi.fn(() =>
    'status' in answer && 'type' in answer && typeof answer.status === 'number'
      ? Promise.reject(new ApiError(answer))
      : Promise.resolve(answer),
  );
  // The server's candidate handles: what TMDB said stays there, for the app's screen.
  const candidate = vi.fn(({ params }: { params: { handle: string } }) => {
    const found = handles[params.handle];
    return found
      ? Promise.resolve({
          handle: params.handle,
          state: 'new',
          title: 'Inceptionary Dreams',
          year: 2010,
          posterUrl: '/api/images/abc',
          expiresAt: stamp,
          ...found,
        })
      : Promise.reject(
          new ApiError({ type: 'about:blank', title: 'No such candidate', status: 404 }),
        );
  });
  const api = {
    discovery: { candidate },
    library: { add },
    quality: {
      listProfiles: () =>
        Promise.resolve({ items: [profile(hd, 'HD-1080p'), profile(uhd, 'Ultra-HD')], total: 2 }),
    },
    settings: {
      get: () =>
        Promise.resolve({
          mediaFolders: [],
          pathMappings: [],
          defaultQualityProfiles: { film: hd },
        }),
    },
    language: {
      getSettings: () =>
        Promise.resolve({
          libraryDefault: 'english_preferred',
          animeDefault: 'original_preferred',
          confidenceThreshold: 0.8,
        }),
    },
  } as unknown as Client;
  return { api, add, candidate };
};

const filmHandle = 'cand_FilmFilmFilmFilmFilm1';
const seriesHandle = 'cand_SeriesSeriesSeries12';
const handles: Record<string, object> = {
  [filmHandle]: { mediaType: 'film', externalIds: { tmdb: '27205', imdb: 'tt1375666' } },
  [seriesHandle]: { mediaType: 'series', externalIds: { tmdb: '1399', tvdb: '121361' } },
};

const replies: unknown[] = [];
afterEach(() => {
  for (const reply of replies.splice(0)) {
    expect(findTmdbData(reply)).toBeUndefined();
    const text = JSON.stringify(reply);
    for (const leak of [
      'Inceptionary',
      'A thief',
      'Dream Heist',
      '/media/',
      '/api/images',
      '2010',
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

const film = {
  mediaType: 'film',
  ids: { tmdb: '27205' },
  asked: 'that dream heist film with Leo',
  qualityProfile: 'ultra-hd',
  languagePreference: 'english_required',
};

const run = async (api: Client, input: object, answer?: Answer): Promise<Reply> => {
  if (!tool.input) throw new Error('no input');
  const reply = await tool.run(tool.input.parse(input), { api, mcp: mcpWith(answer) });
  replies.push(reply);
  return reply as Reply;
};

const text = (reply: Reply) => reply.content?.map((item) => item.text).join('') ?? '';

describe('add_title', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'add_title.ts');
    }).not.toThrow();
  });

  it("asks first, in the user's words and the id, and adds nothing yet", async () => {
    const { api, add } = fakeApi();
    const reply = await run(api, film);
    expect(askedMessage(reply)).toBe(
      'Add the film "that dream heist film with Leo" (TMDB id 27205) to the library, with the ' +
        'quality profile "Ultra-HD" and English required? Check the id is the one you mean.',
    );
    expect(add).not.toHaveBeenCalled();
  });

  it('adds on yes, and answers the ArrHub id without the title', async () => {
    const { api, add } = fakeApi();
    const reply = await run(api, film, yes);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          mediaType: 'film',
          externalIds: { tmdb: '27205' },
          qualityProfileId: uhd,
          languagePreference: 'english_required',
          searchNow: false,
        },
      }),
    );
    expect(reply.structuredContent).toEqual({
      added: true,
      titleId,
      type: 'film',
      status: 'wanted',
      monitored: true,
      qualityProfile: 'Ultra-HD',
      lang: 'english_required',
      searching: false,
    });
  });

  it('uses the defaults when the model leaves them out, and says so', async () => {
    const { api, add } = fakeApi(
      detail('film', { qualityProfileId: hd, languagePreference: undefined }),
    );
    const input = {
      mediaType: 'film',
      ids: { imdb: 'tt1375666' },
      asked: 'Inception',
      searchNow: true,
    };
    expect(askedMessage(await run(api, input))).toBe(
      'Add the film "Inception" (IMDb id tt1375666) to the library, with the quality profile ' +
        '"HD-1080p" and English preferred (the default), and search for it now? Check the id is ' +
        'the one you mean.',
    );
    const reply = await run(api, input, yes);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          mediaType: 'film',
          externalIds: { imdb: 'tt1375666' },
          qualityProfileId: hd,
          searchNow: true,
        },
      }),
    );
    expect(reply.structuredContent).toMatchObject({ lang: 'english_preferred', searching: true });
  });

  it("names an anime by its AniList name, never a film's", async () => {
    const anime = detail('anime', {
      title: 'Shingeki no Kyojin',
      externalIds: { anilist: '16498' },
      languagePreference: 'original_preferred',
    });
    const { api } = fakeApi(anime);
    const input = { mediaType: 'anime', ids: { anilist: '16498' }, asked: 'attack on titan' };
    expect(askedMessage(await run(api, input))).toMatch(
      /^Add the anime "attack on titan" \(AniList id 16498\) to the library, with the quality profile the server chooses and original language preferred \(the default\)\?/,
    );
    const reply = await run(api, input, yes);
    expect(reply.structuredContent).toMatchObject({
      name: 'Shingeki no Kyojin',
      nameFrom: 'anilist',
    });
  });

  it.each<Answer>([
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { confirm: false } },
  ])('adds nothing when the answer is %j', async (answer) => {
    const { api, add } = fakeApi();
    const reply = await run(api, film, answer);
    expect(text(reply)).toMatch(/did not confirm/);
    expect(add).not.toHaveBeenCalled();
  });

  it('refuses before asking when an id is missing or the profile is unknown', async () => {
    const { api, add } = fakeApi();
    const anime = await run(api, { mediaType: 'anime', ids: { tmdb: '1' }, asked: 'x' }, yes);
    expect(text(anime)).toBe('Not added: an anime needs an AniList id. Ask the user for it.');
    const profile = await run(api, { ...film, qualityProfile: '4K' }, yes);
    expect(text(profile)).toBe(
      'No quality profile is called that. The profiles are: HD-1080p, Ultra-HD.',
    );
    expect(askedMessage(profile)).toBeUndefined();
    expect(add).not.toHaveBeenCalled();
    expect(() => tool.input?.parse({ mediaType: 'film', ids: {}, asked: 'x' })).toThrow(
      /at least one id/,
    );
  });

  it("answers the server's refusals in its own words, which can't name the title", async () => {
    const already = fakeApi({
      type: problemTypes.alreadyInLibrary,
      title: 'Conflict',
      status: 409,
      detail: 'Inceptionary Dreams (2010) is already in the library',
    });
    const reply = await run(already.api, film, yes);
    expect(reply.isError).toBe(true);
    expect(text(reply)).toBe(
      'Not added: that title is already in the library. get_library lists it.',
    );

    const unknown = fakeApi({ type: 'about:blank', title: 'Not Found', status: 404 });
    expect(text(await run(unknown.api, film, yes))).toMatch(/no title has that id/);

    const invalid = fakeApi({
      type: problemTypes.validationFailed,
      title: 'Bad Request',
      status: 400,
      errors: [{ path: 'body.qualityProfileId', message: 'no such quality profile' }],
    });
    expect(text(await run(invalid.api, film, yes))).toBe(
      'Not added: body.qualityProfileId: no such quality profile',
    );
  });
});

describe('add_title by candidate handle', () => {
  const byHandle = { mediaType: 'film', candidate: filmHandle, asked: 'the dream heist one' };

  // The handle's ids are TMDB's: they go to the add, never back to the model.
  const idsLeak = (reply: unknown) => {
    const text = JSON.stringify(reply);
    for (const leak of ['27205', 'tt1375666', '1399', '121361']) expect(text).not.toContain(leak);
  };

  it("asks by the user's words and the handle, and adds with the ids it stands for", async () => {
    const { api, add, candidate } = fakeApi();
    const asking = await run(api, byHandle);
    idsLeak(asking);
    expect(askedMessage(asking)).toBe(
      `Add the film "the dream heist one" (the candidate ${filmHandle}, which the app shows) to ` +
        'the library, with the quality profile "HD-1080p" and English preferred (the default)? ' +
        'Check the id is the one you mean.',
    );
    expect(add).not.toHaveBeenCalled();
    const reply = await run(api, byHandle, yes);
    idsLeak(reply);
    expect(candidate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { handle: filmHandle } }),
    );
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          mediaType: 'film',
          externalIds: { tmdb: '27205', imdb: 'tt1375666' },
          qualityProfileId: hd,
          searchNow: false,
        },
      }),
    );
    expect(reply.structuredContent).toMatchObject({ added: true, titleId, type: 'film' });
  });

  it('refuses an expired or unknown handle, and one of another media type', async () => {
    const { api, add } = fakeApi();
    const expired = await run(api, { ...byHandle, candidate: 'cand_GoneGoneGoneGoneGone1' }, yes);
    expect(text(expired)).toBe(
      'Not added: that candidate handle has expired or never existed. Look the title up again ' +
        'with find_title.',
    );
    const series = await run(api, { ...byHandle, candidate: seriesHandle }, yes);
    expect(text(series)).toBe('Not added: that handle is a series, not a film.');
    idsLeak(series);
    expect(add).not.toHaveBeenCalled();
  });

  it('takes a handle or ids, not both, and never a handle for anime', async () => {
    const { api, add, candidate } = fakeApi();
    expect(text(await run(api, { ...byHandle, ids: { tmdb: '1' } }))).toMatch(/not both/);
    expect(text(await run(api, { mediaType: 'film', asked: 'x' }))).toMatch(/give the ids/);
    expect(text(await run(api, { ...byHandle, mediaType: 'anime' }))).toMatch(/AniList id/);
    expect(() => tool.input?.parse({ ...byHandle, candidate: '27205' })).toThrow(/candidate/);
    expect(candidate).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });
});

describe('add_title over MCP', () => {
  let close: (() => Promise<unknown>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('asks the person through elicitation, and adds on yes', async () => {
    const { api, add } = fakeApi();
    const asked: string[] = [];
    const session = await connect([tool], api, 'modern', (message) => {
      asked.push(message);
      return yes;
    });
    close = session.close;
    const result = await session.client.callTool({ name: 'add_title', arguments: film });
    replies.push(result, asked);
    expect(asked).toEqual([expect.stringMatching(/^Add the film "that dream heist film/)]);
    expect(result.structuredContent).toMatchObject({ added: true, titleId });
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('adds nothing for a client that cannot ask, nor for a 2025 one', async () => {
    const { api, add } = fakeApi();
    const modern = await connect([tool], api, 'modern');
    close = modern.close;
    await expect(modern.client.callTool({ name: 'add_title', arguments: film })).rejects.toThrow(
      /elicitation/,
    );
    await modern.close();
    const legacy = await connect([tool], api, 'legacy', () => yes);
    close = legacy.close;
    const result = await legacy.client.callTool({ name: 'add_title', arguments: film });
    expect(result.isError).toBe(true);
    expect(add).not.toHaveBeenCalled();
  });
});
