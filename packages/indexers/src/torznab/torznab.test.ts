import { readFileSync } from 'node:fs';
import {
  IndexerIdSchema,
  PluginError,
  type IndexerQuery,
  type IndexerResult,
} from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TorznabIndexer, type TorznabConfig } from './torznab.js';

const indexerId = IndexerIdSchema.parse('123e4567-e89b-12d3-a456-426614174000');
const apiKey = 'test-key-1234';
const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));

type Route = (url: URL) => Response;

/** Answers fetch in this process. Nothing goes to the network. */
function serve(route: Route) {
  const fetch = vi.fn((input: URL) => Promise.resolve(route(input)));
  vi.stubGlobal('fetch', fetch);
  return {
    urls: () => fetch.mock.calls.map(([url]) => url.href),
    lastQuery: () => Object.fromEntries(fetch.mock.calls.at(-1)?.[0].searchParams ?? []),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const xml = (body: string | Buffer | null, init: ResponseInit = {}) =>
  new Response(body === null || typeof body === 'string' ? body : new Uint8Array(body), init);

/** Serves these caps, and this feed for every search. */
const site = (caps: string, feed = 'animetosho.xml') =>
  serve((url) => xml(fixture(url.searchParams.get('t') === 'caps' ? caps : feed)));

const indexer = (config: Partial<TorznabConfig> = {}) =>
  new TorznabIndexer({
    indexerId,
    baseUrl: 'https://site.example',
    apiKey,
    minIntervalMs: 0,
    ...config,
  });

async function failure(promise: Promise<unknown>): Promise<PluginError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) throw new Error(`not a PluginError: ${String(error)}`);
  expect(error.message).not.toContain(apiKey);
  expect(error.cause).toBeUndefined();
  return error;
}

/** Everything but the download link, the one place a key may be. */
const withoutLinks = (results: IndexerResult[]) =>
  JSON.stringify(results.map((result) => ({ ...result, downloadUrl: '' })));

const caps = (urls: string[]) => urls.filter((url) => url.includes('t=caps'));

const film = { mediaType: 'film', kind: 'film', title: 'Out of the Past', year: 1947 } as const;
const episode = {
  mediaType: 'series',
  kind: 'episode',
  title: 'Better Call Saul',
  season: 1,
  episode: 5,
} as const;

const seasonPack = { mediaType: 'series', kind: 'episode', title: 'Better Call Saul' } as const;

describe('getCapabilities', () => {
  it("maps Prowlarr's categories and ids", async () => {
    site('prowlarr-caps.xml');
    const { categories, ...ids } = await indexer().getCapabilities();
    expect(ids).toEqual({ filmIds: ['imdb', 'tmdb'], episodeIds: ['tvdb', 'imdb'] });
    expect(categories.map(({ id, name, mediaTypes }) => ({ id, name, mediaTypes }))).toEqual([
      { id: 1000, name: 'Console', mediaTypes: ['game'] },
      { id: 1090, name: 'Console/Other', mediaTypes: ['game'] },
      { id: 1180, name: 'Console/PS4', mediaTypes: ['game'] },
      { id: 2000, name: 'Movies', mediaTypes: ['film'] },
      { id: 2040, name: 'Movies/HD', mediaTypes: ['film'] },
      { id: 5000, name: 'TV', mediaTypes: ['series', 'anime'] },
      { id: 5040, name: 'TV/HD', mediaTypes: ['series', 'anime'] },
      { id: 5070, name: 'TV/Anime', mediaTypes: ['anime'] },
      { id: 7000, name: 'Books', mediaTypes: [] },
      { id: 100001, name: 'Anime - English-translated', mediaTypes: [] },
    ]);
    const platforms = Object.fromEntries(categories.map(({ id, platforms }) => [id, platforms]));
    expect(platforms[1000]).toEqual(expect.arrayContaining(['switch', 'ps4', 'ps5', 'other']));
    expect(platforms[1000]).not.toContain('windows');
    expect(platforms[1090]).toEqual(expect.arrayContaining(['switch', 'ps5', 'other']));
    expect(platforms[1090]).not.toContain('ps4');
    expect(platforms[1180]).toEqual(['ps4']);
    expect(platforms[2000]).toEqual([]);
  });

  it('reads a Newznab site that leaves out what it supports', async () => {
    site('newznab-caps.xml');
    const capabilities = await indexer().getCapabilities();
    expect(capabilities).toMatchObject({ filmIds: [], episodeIds: [] });
    expect(capabilities.categories.map(({ id }) => id)).toEqual([
      5000, 5070, 5080, 5020, 5040, 5050, 5030, 5060, 5010, 5999, 7000, 7010, 8000, 8020,
    ]);
  });

  it('reads Anime Tosho, which has neither TV nor film searches', async () => {
    site('animetosho-caps.xml');
    expect(await indexer().getCapabilities()).toEqual({
      categories: [
        { id: 5070, name: 'Anime', mediaTypes: ['anime'], platforms: [] },
        { id: 2020, name: 'Movies/Other', mediaTypes: ['film'], platforms: [] },
      ],
      filmIds: [],
      episodeIds: [],
    });
  });

  it('asks once for searches that start together, and again after a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { urls } = site('prowlarr-caps.xml');
      const provider = indexer();
      await Promise.all([provider.search(film), provider.search(film), provider.getCapabilities()]);
      expect(caps(urls())).toHaveLength(1);
      vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
      await provider.getCapabilities();
      expect(caps(urls())).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tries again after a failure', async () => {
    let calls = 0;
    serve(() => {
      calls += 1;
      return calls === 1 ? xml('', { status: 500 }) : xml(fixture('prowlarr-caps.xml'));
    });
    const provider = indexer();
    expect((await failure(provider.getCapabilities())).kind).toBe('unreachable');
    expect((await provider.getCapabilities()).filmIds).toEqual(['imdb', 'tmdb']);
  });

  it('rejects a document that is not caps', async () => {
    site('animetosho.xml');
    expect((await failure(indexer().getCapabilities())).kind).toBe('bad_response');
  });
});

describe('the API address', () => {
  it.each([
    ['https://site.example', 'https://site.example/api?apikey=test-key-1234&t=caps'],
    [
      'http://prowlarr.local:9696/1/',
      'http://prowlarr.local:9696/1/api?apikey=test-key-1234&t=caps',
    ],
    [
      'http://jackett.local:9117/api/v2.0/indexers/x/results/torznab/',
      'http://jackett.local:9117/api/v2.0/indexers/x/results/torznab?apikey=test-key-1234&t=caps',
    ],
    [
      'https://site.example/feed?uid=5',
      'https://site.example/feed/api?uid=5&apikey=test-key-1234&t=caps',
    ],
  ])('%s', async (baseUrl, expected) => {
    const { urls } = serve(() => xml(fixture('prowlarr-caps.xml')));
    await indexer({ baseUrl }).getCapabilities();
    expect(urls()).toEqual([expected]);
  });

  it('has no apikey without a key', async () => {
    const { urls } = serve(() => xml(fixture('prowlarr-caps.xml')));
    await indexer({ apiKey: undefined }).getCapabilities();
    expect(urls()).toEqual(['https://site.example/api?t=caps']);
  });
});

describe('search', () => {
  const common = { extended: '1', limit: '100', apikey: apiKey };

  it.each<[string, IndexerQuery, Record<string, string>]>([
    [
      'a film by IMDb id',
      { ...film, externalIds: { imdb: 'tt0039689', tmdb: '678' } },
      { t: 'movie', imdbid: '0039689', cat: '2000,2040' },
    ],
    [
      'a film by TMDB id',
      { ...film, externalIds: { tmdb: '678', tvdb: '1' } },
      { t: 'movie', tmdbid: '678', cat: '2000,2040' },
    ],
    [
      'a film by title, with a useless id',
      { ...film, externalIds: { imdb: 'unknown' } },
      { t: 'search', q: 'Out of the Past 1947', cat: '2000,2040' },
    ],
    [
      'an episode by TVDB id',
      { ...episode, externalIds: { tvdb: '273181', imdb: 'tt3032476' } },
      { t: 'tvsearch', tvdbid: '273181', season: '1', ep: '5', cat: '5000,5040' },
    ],
    [
      'the specials by IMDb id',
      { ...seasonPack, season: 0, externalIds: { imdb: 'tt3032476' } },
      { t: 'tvsearch', imdbid: '3032476', season: '00', cat: '5000,5040' },
    ],
    [
      'an episode by title',
      { ...episode, externalIds: { anilist: '1' } },
      { t: 'tvsearch', q: 'Better Call Saul', season: '1', ep: '5', cat: '5000,5040' },
    ],
    [
      'anime by text, in TV categories too',
      { mediaType: 'anime', kind: 'text', text: ' Frame Arms Girl 07 ' },
      { t: 'search', q: 'Frame Arms Girl 07', cat: '5000,5040,5070' },
    ],
    [
      'an anime film, in film categories too',
      { mediaType: 'anime', kind: 'film', title: 'Akira', year: 1988 },
      { t: 'search', q: 'Akira 1988', cat: '2000,2040,5000,5040,5070' },
    ],
    [
      'a game for one platform',
      { mediaType: 'game', platform: 'ps4', kind: 'text', text: 'Bloodborne' },
      { t: 'search', q: 'Bloodborne', cat: '1000,1180' },
    ],
    [
      'a game for a console without its own category',
      { mediaType: 'game', platform: 'switch', kind: 'text', text: 'Zelda' },
      { t: 'search', q: 'Zelda', cat: '1000,1090' },
    ],
    [
      'a game in the categories chosen for this indexer, leaving out any it lacks',
      {
        mediaType: 'game',
        platform: 'switch',
        kind: 'text',
        text: 'Zelda',
        categories: [1180, 1090, 424242],
      },
      { t: 'search', q: 'Zelda', cat: '1090,1180' },
    ],
    [
      'the newest films',
      { mediaType: 'film', kind: 'text', text: '' },
      { t: 'search', cat: '2000,2040' },
    ],
  ])('asks for %s', async (_, query, expected) => {
    const { lastQuery } = site('prowlarr-caps.xml');
    await indexer().search(query);
    expect(lastQuery()).toEqual({ ...common, ...expected });
  });

  it('writes spaces as %20', async () => {
    const { urls } = site('prowlarr-caps.xml');
    await indexer().search({ mediaType: 'film', kind: 'text', text: 'a+b c&d' });
    expect(urls().at(-1)).toContain('q=a%2Bb%20c%26d');
  });

  it('falls back to a plain title search where the site has nothing better', async () => {
    const { lastQuery } = site('animetosho-caps.xml');
    await indexer().search({ ...episode, mediaType: 'anime', externalIds: { tvdb: '1' } });
    expect(lastQuery()).toEqual({
      t: 'search',
      q: 'Better Call Saul S01E05',
      cat: '5070',
      extended: '1',
      limit: '100',
      apikey: apiKey,
    });
  });

  it('asks nothing when no category fits', async () => {
    const { urls } = site('prowlarr-caps.xml');
    expect(await indexer().search({ mediaType: 'music', kind: 'text', text: 'x' })).toEqual([]);
    expect(await indexer().search({ ...film, mediaType: 'game', platform: 'windows' })).toEqual([]);
    expect(urls().filter((url) => !url.includes('t=caps'))).toEqual([]);
  });

  it('reads Anime Tosho, preferring the torrent file to the magnet link', async () => {
    site('animetosho-caps.xml', 'animetosho.xml');
    const results = await indexer().search({ mediaType: 'anime', kind: 'text', text: 'x' });
    expect(results).toEqual([
      {
        releaseName: '[finFAGs]_Frame_Arms_Girl_07_(1280x720_TV_AAC)_[1262B6F7].mkv',
        indexerId,
        downloadUrl: 'http://storage.localhost/torrents/123451.torrent',
        detailsUrl:
          'https://localhost/view/finfags-_frame_arms_girl_07_-1280x720_tv_aac-_-1262b6f7-mkv.123451',
        infoHash: '2d69a861bef5a9f2cdf791b7328e37b7953205e1',
        sizeBytes: 316477946,
        publishDate: '2017-05-17T20:36:06.000Z',
        guid: 'https://localhost/view/123451',
        categories: [5070, 100001],
        attributes: { files: ['1'] },
      },
      {
        releaseName: '[HorribleSubs] Frame Arms Girl - 07 [720p].mkv',
        indexerId,
        downloadUrl: 'http://storage.localhost/torrents/123452.torrent',
        detailsUrl: 'https://localhost/view/horriblesubs-frame-arms-girl-07-720p-mkv.123452',
        infoHash: 'bff4afebcd50c21949ed6a06323d2120c649bd82',
        sizeBytes: 473987489,
        publishDate: '2017-05-15T19:15:56.000Z',
        guid: 'https://localhost/view/123452',
        categories: [5070, 100001],
        attributes: { files: ['1'] },
      },
    ]);
  });

  it('reads HDAccess, keeping its passkey in the download link only', async () => {
    site('prowlarr-caps.xml', 'hdaccess.xml');
    const results = await indexer().search(film);
    expect(results).toHaveLength(5);
    expect(results[0]).toEqual({
      releaseName: 'Better Call Saul S01E05 Alpine Shepherd 1080p NF WEBRip DD5.1 x264',
      indexerId,
      downloadUrl: 'https://hdaccess.net/download.php?torrent=11515&passkey=123456',
      detailsUrl: 'https://hdaccess.net/details.php?id=11515&hit=1',
      infoHash: '63e07ff523710ca268567dad344ce1e0e6b7e8a3',
      sizeBytes: 2538463390,
      seeders: 7,
      leechers: 0,
      publishDate: '2015-03-14T21:10:42.000Z',
      guid: 'https://hdaccess.net/details.php?id=11515',
      categories: [5000, 5040, 100009, 100036],
      attributes: {
        rageid: ['37780'],
        imdb: ['3032476'],
        tvdbid: ['273181'],
        type: ['series'],
        minimumratio: ['1.0'],
        minimumseedtime: ['172800'],
      },
    });
    expect(withoutLinks(results)).not.toContain('123456');
    expect(withoutLinks(results)).not.toMatch(/cover|banner|postimg/);
  });

  it('reads MoreThanTV, with plain elements and a hash that was taken out', async () => {
    site('prowlarr-caps.xml', 'morethantv.xml');
    const [first] = await indexer().search(film);
    expect(first).toEqual({
      releaseName: 'Out of the Past 1947 720p BluRay FLAC2.0 x264-CtrlHD.mkv',
      indexerId,
      downloadUrl:
        'https://www.morethantv.me/torrents.php?action=download&id=(removed)&authkey=(removed)&torrent_pass=(removed)',
      // No details link or guid: they hold "(removed)", like the keys in the download link.
      sizeBytes: 5412993028,
      seeders: 3,
      leechers: 0,
      publishDate: '2022-12-20T21:32:17.000Z',
      categories: [2000, 2040],
      attributes: {
        poster: ['anon'],
        downloadvolumefactor: ['1'],
        uploadvolumefactor: ['1'],
        tag: ['anonymous'],
        imdb: ['0039689'],
        imdbid: ['tt0039689'],
        files: ['1'],
        grabs: ['2'],
      },
    });
  });

  it('reads The Pirate Bay through Jackett, with magnet links', async () => {
    site('prowlarr-caps.xml', 'thepiratebay.xml');
    const results = await indexer().search(episode);
    expect(results.length).toBeGreaterThan(1);
    expect(results[0]).toMatchObject({
      releaseName: 'Series Title S05E02 HDTV x264-Xclusive [eztv]',
      infoHash: '9fb267cff5ae5603f07a347676ec3bf3e35f75e1',
      detailsUrl:
        'https://thepiratebay.se/torrent/11811366/Series_Title_S05E02_HDTV_x264-Xclusive_%5Beztv%5D',
      sizeBytes: 388895872,
      seeders: 34128,
      leechers: 2596,
      categories: [5000],
    });
    expect(results[0]?.downloadUrl).toMatch(/^magnet:\?xt=urn:btih:9fb267cff5ae5603f07a/);
  });

  it('skips broken items and leaves out broken or unsafe fields', async () => {
    site('prowlarr-caps.xml', 'messy.xml');
    expect(await indexer().search(film)).toEqual([
      {
        releaseName: 'Relative&nbsp;Link 2020 1080p WEB-DL-GRP',
        indexerId,
        // The magnet link wins over <link>, which is often the details page.
        downloadUrl: 'magnet:?xt=urn:btih:VU2QYN66WU7FTPXSG3TFDRXW6KTEBPBF',
        detailsUrl: 'https://site.example/details/1',
        guid: '/download/1.torrent',
        infoHash: 'ad350c37deb53e59bef236e651c6f6f2a640bc25',
        sizeBytes: 1000,
        publishDate: '2020-05-06T07:08:09.000Z',
        categories: [2000, 2040],
        attributes: { language: ['English'], password: ['0'] },
      },
      {
        releaseName: 'Future Date And Tracker Key',
        indexerId,
        downloadUrl: 'https://site.example/dl/6?torrent_pass=0f0f0f0f',
        sizeBytes: 2000,
        seeders: 4,
        leechers: 5,
        guid: 'site-6',
        categories: [],
        attributes: {},
      },
    ]);
  });

  it('rejects a feed with a DTD, without expanding anything', async () => {
    const bomb =
      '<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><rss><channel><item><title>&b;</title></item></channel></rss>';
    serve((url) =>
      url.searchParams.get('t') === 'caps' ? xml(fixture('prowlarr-caps.xml')) : xml(bomb),
    );
    expect(await failure(indexer().search(film))).toMatchObject({
      kind: 'bad_response',
      message: 'the indexer sent XML with a DTD, which is not allowed',
    });
  });

  it('rejects an HTML page, such as a login form', async () => {
    serve((url) =>
      url.searchParams.get('t') === 'caps'
        ? xml(fixture('prowlarr-caps.xml'))
        : xml('<!DOCTYPE html><html><body><form>Log in</form></body></html>'),
    );
    expect((await failure(indexer().search(film))).kind).toBe('bad_response');
  });
});

describe('errors', () => {
  const answer = (body: string, init: ResponseInit = {}) => serve(() => xml(body, init));
  const error = (code: number, description: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><error code="${String(code)}" description="${description}" />`;

  it('reads a refused key from a real answer', async () => {
    serve(() => xml(fixture('unauthorized.xml')));
    expect(await failure(indexer().getCapabilities())).toMatchObject({
      kind: 'auth',
      message: 'the indexer refused the API key (error 100)',
    });
  });

  it.each([
    [101, 'Account suspended', 200, 'auth'],
    [201, `Incorrect parameter (apikey=${apiKey})`, 200, 'bad_response'],
    [202, 'No such function', 400, 'bad_response'],
    [300, 'No such item', 200, 'not_found'],
    [500, 'Request limit reached', 200, 'rate_limited'],
    [501, 'Download limit reached', 200, 'rate_limited'],
    [500, 'Object reference not set', 500, 'unreachable'],
    [900, 'Jackett: the site is down', 200, 'unreachable'],
    [429, 'Indexer is disabled till later', 429, 'rate_limited'],
  ])('error %i, %s, with HTTP %i is %s', async (code, description, status, kind) => {
    answer(error(code, description), { status });
    const caught = await failure(indexer().getCapabilities());
    expect(caught.kind).toBe(kind);
    expect(caught.message).not.toContain(description);
  });

  it('knows a missing key', async () => {
    answer(error(200, 'Missing parameter'));
    expect((await failure(indexer({ apiKey: undefined }).getCapabilities())).kind).toBe('auth');
    answer(error(200, 'Missing parameter'));
    expect((await failure(indexer().getCapabilities())).kind).toBe('bad_response');
  });

  it('passes on Retry-After', async () => {
    answer(error(429, 'Indexer Query Limit reached'), {
      status: 429,
      headers: { 'retry-after': '90' },
    });
    expect(await failure(indexer().getCapabilities())).toMatchObject({
      kind: 'rate_limited',
      retryAfterSeconds: 90,
    });
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [404, 'not_found'],
    [502, 'unreachable'],
  ])('HTTP %i without a document is %s', async (status, kind) => {
    answer('<html>nope</html>', { status });
    expect((await failure(indexer().getCapabilities())).kind).toBe(kind);
  });

  it('never puts the key in a message, even when fetch fails with the address', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: URL) => Promise.reject(new TypeError(`fetch failed for ${url.href}`))),
    );
    expect(await failure(indexer().getCapabilities())).toMatchObject({
      kind: 'unreachable',
      message: 'could not reach the indexer: the connection failed',
    });
  });
});

describe('test', () => {
  it('asks for caps every time, then searches every category it uses', async () => {
    const { urls, lastQuery } = site('prowlarr-caps.xml');
    const provider = indexer();
    await provider.test();
    await provider.test();
    expect(caps(urls())).toHaveLength(2);
    expect(lastQuery()).toEqual({
      t: 'search',
      cat: '1000,1090,1180,2000,2040,5000,5040,5070',
      extended: '1',
      limit: '100',
      apikey: apiKey,
    });
  });

  it('fails when the search does', async () => {
    site('prowlarr-caps.xml', 'unauthorized.xml');
    expect((await failure(indexer().test())).kind).toBe('auth');
  });
});

describe('cancelling', () => {
  it('stops a search that waits for the rate limit', async () => {
    site('prowlarr-caps.xml');
    const provider = indexer({ minIntervalMs: 60_000 });
    const reason = new Error('stopped');
    const controller = new AbortController();
    const search = provider.search(film, controller);
    setTimeout(() => {
      controller.abort(reason);
    }, 20);
    await expect(search).rejects.toBe(reason);
  });

  it('rejects at once with a signal that has already aborted', async () => {
    const { urls } = site('prowlarr-caps.xml');
    const signal = AbortSignal.abort(new Error('early'));
    await expect(indexer().search(film, { signal })).rejects.toThrow('early');
    await expect(indexer().fetchTorrent('magnet:?xt=1', { signal })).rejects.toThrow('early');
    await expect(indexer().fetchDetails('https://site.example/1', { signal })).rejects.toThrow(
      'early',
    );
    expect(urls()).toEqual([]);
  });

  it('passes the signal on to fetch', async () => {
    const controller = new AbortController();
    const reason = new Error('stopped');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_: URL, { signal }: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => {
              reject(signal.reason as Error);
            });
            controller.abort(reason);
          }),
      ),
    );
    await expect(indexer().getCapabilities(controller)).rejects.toBe(reason);
  });
});

describe('fetchTorrent', () => {
  const torrent = Buffer.from('d8:announce3:url4:infod4:name1:a6:lengthi1eee');
  const magnetUri = 'magnet:?xt=urn:btih:9fb267cff5ae5603f07a347676ec3bf3e35f75e1&dn=A';

  it('returns a magnet link without asking anyone', async () => {
    const { urls } = serve(() => xml(''));
    expect(await indexer().fetchTorrent(magnetUri)).toEqual({ kind: 'magnet', magnetUri });
    expect(urls()).toEqual([]);
  });

  it('downloads a torrent file', async () => {
    serve(() => xml(torrent));
    expect(await indexer().fetchTorrent('https://site.example/dl/1?passkey=abcdef')).toEqual({
      kind: 'file',
      content: new Uint8Array(torrent),
    });
  });

  it('follows a redirect to a magnet link', async () => {
    const { urls } = serve(() => xml(null, { status: 302, headers: { location: magnetUri } }));
    expect(await indexer().fetchTorrent('http://prowlarr.local/1/download?link=x')).toEqual({
      kind: 'magnet',
      magnetUri,
    });
    expect(urls()).toHaveLength(1);
  });

  it('takes a magnet link sent as the file', async () => {
    serve(() => xml(`${magnetUri}\n`));
    expect(await indexer().fetchTorrent('https://site.example/dl/1')).toEqual({
      kind: 'magnet',
      magnetUri,
    });
  });

  it.each<[string, () => Response, string]>([
    ['a login page', () => xml('<html>Log in</html>'), 'bad_response'],
    ['half a torrent', () => xml(torrent.subarray(0, 20)), 'bad_response'],
    ['a refused key', () => xml(fixture('unauthorized.xml')), 'auth'],
    ['a missing torrent', () => xml('', { status: 404 }), 'not_found'],
    [
      'a used-up limit',
      () => xml('', { status: 429, headers: { 'retry-after': '5' } }),
      'rate_limited',
    ],
  ])('rejects %s', async (_, route, kind) => {
    serve(route);
    expect((await failure(indexer().fetchTorrent('https://site.example/dl/1'))).kind).toBe(kind);
  });

  it('rejects a link that is not for the web', async () => {
    const error = await failure(indexer().fetchTorrent('file:///etc/passwd'));
    expect(error.kind).toBe('bad_response');
  });
});

describe('fetchDetails', () => {
  it('returns the page as text, in its own encoding', async () => {
    serve(() =>
      xml(Buffer.from('<p>Audio: Français</p>', 'latin1'), {
        headers: { 'content-type': 'text/html; charset=ISO-8859-1' },
      }),
    );
    expect(await indexer().fetchDetails('https://site.example/details/1')).toBe(
      '<p>Audio: Français</p>',
    );
  });

  it('rejects a missing page', async () => {
    serve(() => xml('', { status: 404 }));
    const error = await failure(indexer().fetchDetails('https://site.example/x'));
    expect(error.kind).toBe('not_found');
  });
});
