import { readFileSync } from 'node:fs';
import {
  IndexerIdSchema,
  PluginError,
  type IndexerQuery,
  type IndexerResult,
} from '@arrhub/contracts';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { builtInDefinitions } from './builtin.js';
import { CardigannIndexer, type CardigannConfig } from './cardigann.js';
import type { CardigannDefinition } from './definition.js';
import { DefinitionError } from './errors.js';

const indexerId = IndexerIdSchema.parse('123e4567-e89b-12d3-a456-426614174000');
const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));

interface Sent {
  method: string;
  url: URL;
  body: string;
}

/** Answers fetch in this process with this route. Nothing goes to the network. */
function serve(route: (url: URL) => Response) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: URL | string, init?: RequestInit) => {
      const url = new URL(input);
      const body = typeof init?.body === 'string' ? init.body : '';
      sent.push({ method: init?.method ?? 'GET', url, body });
      return Promise.resolve(route(url));
    }),
  );
  return sent;
}

const page = (name: string, init?: ResponseInit) => () =>
  new Response(new Uint8Array(fixture(name)), init);

afterEach(() => {
  vi.unstubAllGlobals();
});

let definitions: Map<string, CardigannDefinition>;
beforeAll(async () => {
  definitions = await builtInDefinitions();
});

function indexer(id: string, config: Partial<CardigannConfig> = {}) {
  const definition = definitions.get(id);
  if (!definition) throw new Error(`no definition ${id}`);
  return new CardigannIndexer({ indexerId, definition, minIntervalMs: 0, ...config });
}

async function failure(promise: Promise<unknown>): Promise<PluginError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) throw new Error(`not a PluginError: ${String(error)}`);
  expect(error.message).not.toMatch(/https?:|\.org|\.info|\.si/);
  expect(error.cause).toBeUndefined();
  return error;
}

const film = { mediaType: 'film', kind: 'film', title: 'Big Buck Bunny', year: 2008 } as const;
const episode = {
  mediaType: 'series',
  kind: 'episode',
  title: 'Sintel',
  season: 1,
  episode: 5,
} as const;
const animeEpisode = { ...episode, mediaType: 'anime' } as const;

const summary = (results: IndexerResult[]) =>
  results.map(({ releaseName, categories, sizeBytes }) => ({ releaseName, categories, sizeBytes }));

describe('built-in definitions', () => {
  it('ships the public sites', () => {
    expect([...definitions.keys()]).toEqual([
      'bangumi-moe',
      'internetarchive',
      'knaben',
      'nekobt',
      'nyaasi',
      'rutor',
      'thepiratebay',
      'yts',
    ]);
  });

  it('maps game categories to platforms where the site has them', async () => {
    const platformsOf = async (id: string) => {
      const { categories } = await indexer(id).getCapabilities();
      return Object.fromEntries(
        categories
          .filter(({ mediaTypes }) => mediaTypes.includes('game'))
          .map(({ name, platforms }) => [name, platforms]),
      );
    };
    const knaben = await platformsOf('knaben');
    expect(knaben.Switch).toEqual(['switch', 'switch_2']);
    expect(knaben.PS2).toEqual(['ps2']);
    expect(knaben.GameCube).toEqual(['gamecube']);
    expect(knaben.PS4).toEqual(['ps4']);
    expect(knaben.Games).toEqual(['windows', 'macos', 'linux']);
    expect(knaben.Other).toEqual(expect.arrayContaining(['snes', 'ps5', 'other']));
    expect(knaben.Other).not.toContain('switch');
    const tpb = await platformsOf('thepiratebay');
    expect(tpb.PSx).toEqual(['ps1', 'ps2', 'ps3', 'ps4', 'ps5']);
    expect(tpb.PC).toEqual(['windows']);
    expect(tpb.Mac).toEqual(['macos']);
    expect(tpb.Wii).toEqual(['wii', 'wii_u', 'gamecube', 'switch', 'switch_2']);
    expect(tpb.Android).toEqual(['android']);
    expect(tpb['IOS (iPad/iPhone)']).toEqual(['other']);
    expect(knaben.Android).toEqual(['android']);
    expect(Object.keys(await platformsOf('nyaasi'))).toEqual(['Software - Games']);
    // These sites have no game categories.
    for (const id of ['yts', 'nekobt', 'rutor']) expect(await platformsOf(id)).toEqual({});
  });

  it('says which ids each site searches by', async () => {
    const ids = async (id: string) => {
      const { filmIds, episodeIds } = await indexer(id).getCapabilities();
      return { filmIds, episodeIds };
    };
    expect(await ids('yts')).toEqual({ filmIds: ['imdb'], episodeIds: [] });
    expect(await ids('rutor')).toEqual({ filmIds: ['imdb'], episodeIds: ['imdb'] });
    expect(await ids('nekobt')).toEqual({ filmIds: [], episodeIds: ['tvdb'] });
    expect(await ids('thepiratebay')).toEqual({ filmIds: [], episodeIds: [] });
  });
});

describe('The Pirate Bay', () => {
  it('searches its JSON API in the film categories', async () => {
    const sent = serve(page('thepiratebay.json'));
    const results = await indexer('thepiratebay').search({ ...film, title: "Big Buck Bunny's" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.origin).toBe('https://apibay.org');
    expect(sent[0]?.url.searchParams.get('q')).toBe('big.buck.bunny.s.2008');
    expect(sent[0]?.url.searchParams.get('cat')).toBe('200,201,202,204,207,209,210,211,299');

    expect(summary(results)).toEqual([
      {
        releaseName: 'Big Buck Bunny 2008 1080p BluRay x264 -OPEN',
        categories: [207],
        sizeBytes: 1468006400,
      },
      { releaseName: 'Sintel S01 720p', categories: [208], sizeBytes: 734003200 },
      { releaseName: 'Free Game Demo PS4', categories: [403], sizeBytes: 52428800 },
    ]);
    const [first] = results;
    expect(first).toMatchObject({
      detailsUrl: 'https://thepiratebay.org/description.php?id=70001',
      infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1',
      seeders: 345,
      leechers: 12,
      publishDate: '2023-11-14T22:13:20.000Z',
      attributes: { imdbid: ['tt1254207'], files: ['3'] },
    });
    // TPB gives only a hash, so the magnet link is built from it.
    const magnet = new URL(first?.downloadUrl ?? '');
    expect(magnet.protocol).toBe('magnet:');
    expect(magnet.searchParams.get('xt')).toBe('urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1');
    expect(magnet.searchParams.get('dn')).toBe('Big Buck Bunny 2008 1080p BluRay x264 -OPEN');
    expect(magnet.searchParams.getAll('tr').length).toBeGreaterThan(0);
  });

  it('asks for the top 100 without keywords, and reads its "no results" row as none', async () => {
    const sent = serve(page('thepiratebay-empty.json'));
    expect(
      await indexer('thepiratebay').search({ mediaType: 'film', kind: 'text', text: ' ' }),
    ).toEqual([]);
    expect(sent[0]?.url.href).toBe('https://apibay.org/precompiled/data_top100_recent.json');
    const error = await failure(indexer('thepiratebay').test());
    expect(error.kind).toBe('bad_response');
  });

  it('searches the categories that can hold the platform asked for', async () => {
    const sent = serve(page('thepiratebay.json'));
    await indexer('thepiratebay').search({
      mediaType: 'game',
      platform: 'ps2',
      kind: 'text',
      text: 'demo',
    });
    // Games, PSx and Games Other.
    expect(sent[0]?.url.searchParams.get('cat')).toBe('400,403,499');
  });

  it('keeps only rows from the uploader setting', async () => {
    serve(page('thepiratebay.json'));
    const results = await indexer('thepiratebay', { settings: { uploader: 'uploader2' } }).search(
      episode,
    );
    expect(results.map(({ releaseName }) => releaseName)).toEqual(['Sintel S01 720p']);
  });

  it('uses the API address setting', async () => {
    const sent = serve(page('thepiratebay.json'));
    await indexer('thepiratebay', { settings: { apiurl: 'mirror.example' } }).search(film);
    expect(sent[0]?.url.origin).toBe('https://mirror.example');
  });
});

describe('YTS', () => {
  it('searches by IMDb id and reads each torrent of each film', async () => {
    const sent = serve(page('yts.json'));
    const results = await indexer('yts').search({ ...film, externalIds: { imdb: 'tt1254207' } });
    expect(Object.fromEntries(sent[0]?.url.searchParams ?? [])).toEqual({
      query_term: 'tt1254207',
      limit: '50',
      sort_by: 'date_added',
      order_by: 'desc',
    });
    // The second film has no torrents, which YTS sometimes sends.
    expect(summary(results)).toEqual([
      {
        releaseName: 'Big Buck Bunny Remastered (2008) 1080p BRRip 5.1 x264 -YTS',
        categories: [44],
        sizeBytes: 1717986918,
      },
      {
        releaseName: 'Big Buck Bunny Remastered (2008) 2160p WEBRip 10Bit x265 -YTS',
        categories: [46],
        sizeBytes: 4402341478,
      },
    ]);
    // Links to old domains are moved to the site's address.
    expect(results[0]).toMatchObject({
      downloadUrl: 'https://yts.pw/torrent/download/DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD4',
      detailsUrl: 'https://yts.pw/movies/big-buck-bunny-2008',
      infoHash: 'ddddddddddddddddddddddddddddddddddddddd4',
      seeders: 120,
      leechers: 15,
      publishDate: '2023-11-14T22:13:20.000Z',
      attributes: { imdbid: ['tt1254207'] },
    });
  });

  it('searches by title and year without an id', async () => {
    const sent = serve(page('yts.json'));
    await indexer('yts').search(film);
    expect(sent[0]?.url.searchParams.get('query_term')).toBe('Big Buck Bunny 2008');
  });

  it('reads a count of 0 as no results', async () => {
    serve(page('yts-empty.json'));
    expect(await indexer('yts').search(film)).toEqual([]);
  });

  it('asks nothing for series or games, which it has no categories for', async () => {
    const sent = serve(page('yts.json'));
    expect(await indexer('yts').search(episode)).toEqual([]);
    expect(await indexer('yts').search({ mediaType: 'game', kind: 'text', text: 'x' })).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe('Knaben', () => {
  it('posts a JSON search to its API with the categories for the platform', async () => {
    const sent = serve(page('knaben.json'));
    await indexer('knaben').search({
      mediaType: 'game',
      platform: 'switch',
      kind: 'text',
      text: 'Homebrew "Collection"',
    });
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.url.href).toBe('https://api.knaben.org/v1');
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual({
      order_by: 'date',
      order_direction: 'desc',
      from: 0,
      size: 100,
      hide_unsafe: true,
      search_type: '100%',
      search_field: 'title',
      query: 'Homebrew "Collection"',
      // Console and Switch. Other is for consoles without a category.
      categories: [7000000, 7009000],
    });
  });

  it('searches the categories chosen for it, in place of those for the platform', async () => {
    const sent = serve(page('knaben.json'));
    await indexer('knaben').search({
      mediaType: 'game',
      platform: 'switch',
      kind: 'text',
      text: 'Homebrew',
      categories: [7010000, 7013000],
    });
    expect(JSON.parse(sent[0]?.body ?? '')).toMatchObject({ categories: [7010000, 7013000] });
  });

  it('reads hits with their links, hashes and subcategories', async () => {
    const sent = serve(page('knaben.json'));
    const results = await indexer('knaben').search(film);
    expect(JSON.parse(sent[0]?.body ?? '')).toMatchObject({ query: 'Big Buck Bunny 2008' });
    expect(summary(results)).toEqual([
      {
        releaseName: 'Big.Buck.Bunny.2008.1080p.BluRay.x264-OPEN',
        categories: [3001000],
        sizeBytes: 1468006400,
      },
      {
        releaseName: 'Sintel S01E02 720p WEB h264-OPEN',
        categories: [2001000, 6001000],
        sizeBytes: 524288000,
      },
      { releaseName: 'Homebrew Collection NSW', categories: [7009000], sizeBytes: 104857600 },
    ]);
    expect(results[0]).toMatchObject({
      downloadUrl: 'https://tracker.example/download/1001.torrent',
      detailsUrl: 'https://tracker.example/torrent/1001/big-buck-bunny/',
      // Without a zone, Knaben's dates are Central European Time.
      publishDate: '2023-11-14T21:13:20.000Z',
    });
    expect(results[1]).toMatchObject({
      downloadUrl: expect.stringMatching(/^magnet:/) as string,
      infoHash: '0123456789abcdef0123456789abcdef01234567',
      publishDate: '2023-11-15T08:00:00.000Z',
    });
    // A javascript: link is dropped, and a hash alone makes a magnet link.
    expect(results[2]?.detailsUrl).toBeUndefined();
    expect(results[2]?.downloadUrl).toMatch(/^magnet:\?xt=urn:btih:1{40}&/);
  });

  it('sends no query fields for a test', async () => {
    const sent = serve(page('knaben.json'));
    await indexer('knaben').test();
    const body = JSON.parse(sent[0]?.body ?? '') as Record<string, unknown>;
    expect(body.query).toBeUndefined();
    expect(body.categories).toEqual(expect.arrayContaining([3000000, 2000000, 6000000, 7009000]));
  });
});

describe('nekoBT', () => {
  it('searches its Torznab feed and reads its fields', async () => {
    const sent = serve(page('nekobt.xml'));
    const results = await indexer('nekobt').search(animeEpisode);
    const parameters = sent[0]?.url.searchParams;
    expect(sent[0]?.url.pathname).toBe('/api/torznab/api');
    expect(parameters?.get('q')).toBe('Sintel S01E05');
    expect(parameters?.get('season')).toBe('1');
    expect(parameters?.get('ep')).toBe('5');
    expect(parameters?.has('apikey')).toBe(false);
    expect(results).toEqual([
      {
        // Tags are cut from the name unless the setting keeps them.
        releaseName: '[Group] Sintel - 05 (1080p) [ABCDEF12]',
        indexerId,
        downloadUrl: 'magnet:?xt=urn:btih:2222222222222222222222222222222222222222&dn=Sintel',
        detailsUrl: 'https://nekobt.to/torrents/5005',
        infoHash: '2222222222222222222222222222222222222222',
        sizeBytes: 1503238554,
        seeders: 42,
        leechers: 3,
        publishDate: '2026-01-03T01:27:58.000Z',
        categories: [5070],
        attributes: { grabs: ['512'] },
      },
      expect.objectContaining({ releaseName: '[Group] Sintel the Movie (1080p) [12345678]' }),
    ]);
  });

  it('searches by TVDB id without keywords', async () => {
    const sent = serve(page('nekobt.xml'));
    await indexer('nekobt').search({ ...animeEpisode, externalIds: { tvdb: '12345' } });
    expect(sent[0]?.url.searchParams.get('tvdbid')).toBe('12345');
    expect(sent[0]?.url.searchParams.get('q')).toBe('');
  });

  it('keeps tags when asked', async () => {
    serve(page('nekobt.xml'));
    const [first] = await indexer('nekobt', { settings: { incltags: true } }).search(animeEpisode);
    expect(first?.releaseName).toBe(
      '[Group] Sintel - 05 (1080p) [ABCDEF12] {Tags: Dual Audio, Softsubs}',
    );
  });
});

describe('Bangumi Moe', () => {
  it('searches its JSON API and reads its fields', async () => {
    const sent = serve(page('bangumi-moe.json'));
    const results = await indexer('bangumi-moe').search(animeEpisode);
    expect(sent.map(({ method, url }) => [method, url.pathname])).toEqual([
      ['GET', '/api/v2/torrent/search'],
    ]);
    expect(sent[0]?.url.searchParams.get('query')).toBe('Sintel S01E05');
    const { categories } = await indexer('bangumi-moe').getCapabilities();
    const byName = Object.fromEntries(categories.map(({ id, name }) => [name, id]));
    expect(results).toEqual([
      {
        releaseName: '[Group] Sintel - 05 (WEB 1920x1080 AVC AAC MKV)',
        indexerId,
        // It gives a hash, so the magnet link is built from it.
        downloadUrl: expect.stringMatching(/^magnet:\?xt=urn:btih:5{40}&/) as string,
        detailsUrl: 'https://bangumi.moe/torrent/aaaaaaaaaaaaaaaaaaaaaaa1',
        infoHash: '5'.repeat(40),
        sizeBytes: 1116691497,
        publishDate: '2026-01-03T01:27:58.123Z',
        categories: [byName.Anime],
        attributes: { grabs: ['18'] },
        // No seeders: the site says 0 for everything, which the least seeders would drop.
      },
      expect.objectContaining({
        releaseName: '[Group] Elephants Dream [BDRip 1080p]',
        categories: [byName['Anime Movie']],
      }),
    ]);
  });

  it('asks for the newest releases for a test', async () => {
    const sent = serve(page('bangumi-moe.json'));
    await indexer('bangumi-moe').test();
    expect(sent[0]?.url.pathname).toBe('/api/torrent/latest');
  });
});

describe('Internet Archive', () => {
  it('searches titles that have a torrent, in the film categories', async () => {
    const sent = serve(page('internetarchive.json'));
    const results = await indexer('internetarchive').search(film);
    expect(Object.fromEntries(sent[0]?.url.searchParams ?? [])).toEqual({
      q: 'title:(Big Buck Bunny 2008) AND format:("Archive BitTorrent") AND mediatype:(movies)',
      'fl[]': 'identifier,title,mediatype,item_size,downloads,btih,publicdate',
      sort: '-publicdate',
      rows: '100',
      output: 'json',
    });
    const { categories } = await indexer('internetarchive').getCapabilities();
    const movies = categories.find(({ name }) => name === 'movies');
    expect(results).toEqual([
      {
        releaseName: 'Big Buck Bunny (2008)',
        indexerId,
        // Its own torrent file, which also names the site as a source. A magnet link would not.
        downloadUrl:
          'https://archive.org/download/big-buck-bunny-2008/big-buck-bunny-2008_archive.torrent',
        detailsUrl: 'https://archive.org/details/big-buck-bunny-2008',
        infoHash: '6'.repeat(40),
        sizeBytes: 734003200,
        seeders: 1,
        leechers: 1,
        publishDate: '2026-01-03T01:27:58.000Z',
        categories: [movies?.id],
        attributes: { grabs: ['1024'] },
      },
      expect.objectContaining({ releaseName: 'Missing title for untitled-item' }),
    ]);
  });
});

describe('Nyaa', () => {
  it('scrapes both search pages and keeps each release once', async () => {
    const sent = serve(page('nyaasi.html'));
    const results = await indexer('nyaasi').search(animeEpisode);
    expect(sent.map(({ url }) => url.searchParams.get('q'))).toEqual([
      'Sintel S01E05',
      'Sintel S01E05',
    ]);
    expect(Object.fromEntries(sent[0]?.url.searchParams ?? [])).toMatchObject({
      f: '0',
      c: '0_0',
      s: 'id',
      o: 'desc',
    });
    const { categories } = await indexer('nyaasi').getCapabilities();
    const byName = Object.fromEntries(categories.map(({ id, name }) => [name, id]));
    expect(summary(results)).toEqual([
      {
        releaseName: '[Group] Sintel - 05 (1080p) [ABCDEF12].mkv',
        categories: [byName['Anime - English-translated']],
        sizeBytes: 1503238554,
      },
      {
        releaseName: '[Raws] Elephants Dream (BD 1920x1080 x264 FLAC)',
        categories: [byName['Anime - Raw']],
        sizeBytes: 734527488,
      },
      {
        releaseName: 'Free Doujin Game v1.02',
        categories: [byName['Software - Games']],
        sizeBytes: 262144000,
      },
    ]);
    expect(results[0]).toMatchObject({
      // Magnet links are preferred by default.
      downloadUrl: expect.stringMatching(/^magnet:\?xt=urn:btih:4{40}&/) as string,
      detailsUrl: 'https://nyaa.si/view/1700001',
      seeders: 1234,
      leechers: 56,
      publishDate: '2023-11-14T22:13:00.000Z',
      attributes: { grabs: ['7890'] },
    });
    // Empty counts fall back to the field's default.
    expect(results[1]).toMatchObject({ seeders: 0, leechers: 0 });
  });

  it('links the torrent file when magnets are not preferred', async () => {
    serve(page('nyaasi.html'));
    const [first] = await indexer('nyaasi', { settings: { prefer_magnet_links: false } }).search(
      animeEpisode,
    );
    expect(first?.downloadUrl).toBe('https://nyaa.si/download/1700001.torrent');
  });

  it('adds a season to titles that have no season or episode when asked', async () => {
    serve(page('nyaasi.html'));
    const results = await indexer('nyaasi', { settings: { sonarr_compatibility: true } }).search(
      animeEpisode,
    );
    expect(results.map(({ releaseName }) => releaseName)).toEqual([
      '[Group] Sintel - 05 (1080p) [ABCDEF12].mkv',
      '[Raws] Elephants Dream S01 (BD 1920x1080 x264 FLAC)',
      'Free Doujin Game v1.02',
    ]);
  });

  it('uses a mirror for its pages and links', async () => {
    const sent = serve(page('nyaasi.html'));
    const [first] = await indexer('nyaasi', { baseUrl: 'https://nyaa.mirror.example' }).search(
      animeEpisode,
    );
    expect(sent[0]?.url.origin).toBe('https://nyaa.mirror.example');
    expect(first?.detailsUrl).toBe('https://nyaa.mirror.example/view/1700001');
  });

  it('passes a test', async () => {
    const sent = serve(page('nyaasi.html'));
    await indexer('nyaasi').test();
    // Without keywords the second path asks for the second page.
    expect(sent.map(({ url }) => url.searchParams.get('p'))).toEqual([null, '2']);
  });
});

describe('RuTor', () => {
  it('scrapes its search page and tidies the Russian names', async () => {
    const sent = serve(page('rutor.html'));
    const results = await indexer('rutor').search(film);
    expect(sent[0]?.url.href).toBe('https://rutor.info/search/0/0/0100/0/Big+Buck+Bunny+2008');
    expect(summary(results)).toEqual([
      {
        releaseName: 'Лунный свет / Moonlight [S04E01 of 22] (2017) WEB-DL-LostFilm',
        categories: [3],
        sizeBytes: 1567663063,
      },
      {
        releaseName: 'Большой кролик / Big Buck Bunny (2008) BDRip 1080p от Open Movie',
        categories: [3],
        sizeBytes: 734129029,
      },
    ]);
    expect(results[0]).toMatchObject({
      // The link has no scheme on the page.
      downloadUrl: 'https://d.rutor.info/download/600001',
      detailsUrl:
        'https://rutor.info/torrent/600001/lunnyj-svet_moonlight-04x01-iz-22-2017-web-dlrip-lostfilm',
      infoHash: '7777777777777777777777777777777777777777',
      seeders: 1234,
      leechers: 56,
      // 27 Окт 17, in Moscow time.
      publishDate: '2017-10-26T21:00:00.000Z',
    });
  });

  it('strips Cyrillic when asked', async () => {
    serve(page('rutor.html'));
    const results = await indexer('rutor', { settings: { stripcyrillic: true } }).search(film);
    expect(results.map(({ releaseName }) => releaseName)).toEqual([
      'Moonlight [S04E01 of 22] (2017) WEB-DL-LostFilm',
      'Big Buck Bunny (2008) BDRip 1080p Open Movie',
    ]);
  });

  it('searches by IMDb id', async () => {
    const sent = serve(page('rutor.html'));
    await indexer('rutor').search({ ...film, externalIds: { imdb: '1254207' } });
    expect(sent[0]?.url.href).toBe('https://rutor.info/search/0/0/010/0/tt1254207');
  });

  it('asks the front page for a test', async () => {
    const sent = serve(page('rutor.html'));
    await indexer('rutor').test();
    expect(sent[0]?.url.href).toBe('https://rutor.info/');
  });
});

describe('failures', () => {
  const statuses: [number, string][] = [
    [403, 'auth'],
    [429, 'rate_limited'],
    [503, 'unreachable'],
  ];
  it.each(statuses)('turns HTTP %i into %s', async (status, kind) => {
    serve(() => new Response('<p>no https://secret.example/ here</p>', { status }));
    const error = await failure(indexer('nyaasi').search(animeEpisode));
    expect(error.kind).toBe(kind);
  });

  it("reads Cloudflare's challenge page as a block", async () => {
    serve(() => new Response('<html><head><title>Just a moment...</title></head></html>'));
    expect((await failure(indexer('rutor').search(film))).kind).toBe('auth');
  });

  it('refuses an answer that is not JSON', async () => {
    serve(() => new Response('<html>maintenance</html>'));
    expect((await failure(indexer('yts').search(film))).kind).toBe('bad_response');
  });

  it('refuses a network failure without its address', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed https://apibay.org/q.php'))),
    );
    expect((await failure(indexer('thepiratebay').search(film))).kind).toBe('unreachable');
    expect((await failure(indexer('knaben').search(film))).kind).toBe('unreachable');
  });

  it('refuses a redirect of a POST', async () => {
    serve(() => new Response(null, { status: 302, headers: { location: 'https://x.example/' } }));
    expect((await failure(indexer('knaben').search(film))).kind).toBe('bad_response');
  });

  it('stops when the caller aborts', async () => {
    serve(page('nyaasi.html'));
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(
      indexer('nyaasi').search(animeEpisode, { signal: controller.signal }),
    ).rejects.toThrow('stopped');
  });

  it('refuses settings the definition does not have, or values that do not fit', () => {
    expect(() => indexer('nyaasi', { settings: { password: 'x' } })).toThrow(DefinitionError);
    expect(() => indexer('nyaasi', { settings: { sort: 'nonsense' } })).toThrow(DefinitionError);
    expect(() => indexer('nyaasi', { settings: { strip_s01: 'yes' } })).toThrow(DefinitionError);
    expect(() => indexer('nyaasi', { baseUrl: 'ftp://nyaa.si/' })).toThrow(DefinitionError);
  });
});

describe('details and torrents', () => {
  it('fetches the details page as the site sent it', async () => {
    const sent = serve(() => new Response('<h1>Описание</h1>'));
    const html = await indexer('rutor').fetchDetails('https://rutor.info/torrent/600001');
    expect(html).toBe('<h1>Описание</h1>');
    expect(sent[0]?.url.href).toBe('https://rutor.info/torrent/600001');
  });

  it('reports a details page that is gone', async () => {
    serve(() => new Response('', { status: 404 }));
    const error = await failure(indexer('nyaasi').fetchDetails('https://nyaa.si/view/1'));
    expect(error.kind).toBe('not_found');
  });

  it('returns magnet links without fetching them', async () => {
    const sent = serve(() => new Response(''));
    const magnet = 'magnet:?xt=urn:btih:4444444444444444444444444444444444444444';
    expect(await indexer('nyaasi').fetchTorrent(magnet)).toEqual({
      kind: 'magnet',
      magnetUri: magnet,
    });
    expect(sent).toEqual([]);
  });

  it('fetches a torrent file, or the magnet link it redirects to', async () => {
    const torrent = new TextEncoder().encode('d4:infod4:name1:aee');
    serve(() => new Response(torrent));
    expect(await indexer('yts').fetchTorrent('https://yts.pw/torrent/download/D4')).toEqual({
      kind: 'file',
      content: torrent,
    });
    const magnet = 'magnet:?xt=urn:btih:7777777777777777777777777777777777777777';
    serve(() => new Response(null, { status: 302, headers: { location: magnet } }));
    expect(await indexer('rutor').fetchTorrent('https://d.rutor.info/download/1')).toEqual({
      kind: 'magnet',
      magnetUri: magnet,
    });
  });

  it('refuses a download that is not a torrent', async () => {
    serve(() => new Response('<html>login</html>'));
    const error = await failure(indexer('yts').fetchTorrent('https://yts.pw/torrent/download/1'));
    expect(error.kind).toBe('bad_response');
  });
});

describe('search', () => {
  const queries: [string, IndexerQuery][] = [
    ['film', film],
    ['episode', episode],
  ];
  it.each(queries)('waits between requests for a %s search', async (_, query) => {
    serve(page('nyaasi.html'));
    const started = performance.now();
    await indexer('nyaasi', { minIntervalMs: 50 }).search({ ...query, mediaType: 'anime' });
    // Two paths, so two requests, one interval apart.
    expect(performance.now() - started).toBeGreaterThanOrEqual(45);
  });
});

describe('FlareSolverr', () => {
  const challenge = () =>
    new Response('<html><head><title>Just a moment...</title></head></html>', {
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
    });
  /** The site always challenges, and FlareSolverr answers with `page`. */
  const behindCloudflare = (page: string) =>
    serve((url) =>
      url.host === 'flaresolverr.test:8191'
        ? Response.json({ status: 'ok', solution: { status: 200, response: page } })
        : challenge(),
    );

  it('fetches a blocked page again through FlareSolverr, read at each search', async () => {
    const sent = behindCloudflare(fixture('rutor.html').toString('utf8'));
    const settings: { address?: string } = {};
    const rutor = indexer('rutor', { flareSolverrUrl: () => settings.address });
    const blocked = await failure(rutor.search(film));
    expect(blocked).toMatchObject({ kind: 'auth' });
    expect(blocked.message).toContain('Set the FlareSolverr address in Settings');

    settings.address = 'http://flaresolverr.test:8191';
    expect((await rutor.search(film)).length).toBeGreaterThan(0);
    const solver = sent.filter(({ url }) => url.host === 'flaresolverr.test:8191');
    expect(solver).toHaveLength(1);
    expect(solver[0]?.url.pathname).toBe('/v1');
    expect(JSON.parse(solver[0]?.body ?? '')).toMatchObject({
      cmd: 'request.get',
      url: expect.stringMatching(/^https:\/\//) as unknown,
    });
  });

  it('takes JSON back out of the page the browser shows', async () => {
    const json = fixture('yts.json').toString('utf8').replaceAll('&', '&amp;');
    behindCloudflare(`<html><head></head><body><pre>${json}</pre></body></html>`);
    const yts = indexer('yts', { flareSolverrUrl: () => 'http://flaresolverr.test:8191/' });
    expect(await yts.search({ ...film, externalIds: { imdb: 'tt1254207' } })).not.toEqual([]);
  });

  it('says when FlareSolverr fails, and is left alone when the site answers', async () => {
    serve((url) =>
      url.host === 'flaresolverr.test:8191'
        ? Response.json({ status: 'error', message: 'Timeout at https://secret.example/' })
        : challenge(),
    );
    const rutor = indexer('rutor', { flareSolverrUrl: () => 'http://flaresolverr.test:8191' });
    expect((await failure(rutor.search(film))).message).toBe(
      'FlareSolverr could not get past Cloudflare',
    );

    const sent = serve(page('nyaasi.html'));
    const nyaa = indexer('nyaasi', { flareSolverrUrl: () => 'http://flaresolverr.test:8191' });
    await nyaa.search(animeEpisode);
    expect(sent.every(({ url }) => url.host === 'nyaa.si')).toBe(true);
  });
});
