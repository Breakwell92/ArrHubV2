import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canDescribeMusic,
  MetadataAlbumEditionDetailsSchema,
  MetadataAlbumEditionSchema,
  MetadataAlbumSchema,
  MetadataChildrenSchema,
  MetadataTitleSchema,
  MetadataTrackMatchSchema,
} from '@arrhub/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Clock } from './client.js';
import { MusicBrainzMetadataProvider } from './provider.js';

// Answers recorded from musicbrainz.org and coverartarchive.org, trimmed. See the README.
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures', `${name}.json`), 'utf8'));

const okComputer = 'b1392450-e666-3926-a536-22c65f834433';
const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const missing = '11111111-1111-4111-8111-111111111111';
const ref = (id: string) => ({ mediaType: 'music', source: 'musicbrainz', id }) as const;

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() };

/** Answers each request from the fixture its address names. */
const fake = (routes: Record<string, unknown>) => {
  const urls: URL[] = [];
  const fetch = vi.fn((address: string) => {
    const url = new URL(address);
    urls.push(url);
    const route = Object.keys(routes).find((path) => `${url.pathname}${url.search}`.includes(path));
    if (route === undefined)
      return Promise.resolve(Response.json(fixture('not-found'), { status: 404 }));
    return Promise.resolve(Response.json(routes[route]));
  });
  const provider = new MusicBrainzMetadataProvider({
    fetch: fetch as unknown as typeof globalThis.fetch,
    clock,
  });
  return { provider, fetch, urls };
};

describe('MusicBrainzMetadataProvider', () => {
  it('searches albums, best match first', async () => {
    const { provider, urls } = fake({
      '/ws/2/release-group?': fixture('search-release-groups-ok-computer'),
    });
    const titles = await provider.search({ mediaType: 'music', text: ' OK Computer ' });
    expect(titles.map((title) => title.title)).toEqual([
      'Ok Computer',
      'OK Computer',
      'OK Computer (8-bit)',
    ]);
    expect(titles[1]).toEqual({
      mediaType: 'music',
      title: 'OK Computer',
      year: 1997,
      releaseDate: '1997-05-21',
      alternativeTitles: [],
      externalIds: { musicbrainz: okComputer },
    });
    for (const title of titles) expect(MetadataTitleSchema.safeParse(title).success).toBe(true);
    expect(urls[0]?.searchParams.get('query')).toBe('ok computer');
    expect(urls[0]?.searchParams.get('limit')).toBe('25');
  });

  it('puts the asked-for year first', async () => {
    const { provider } = fake({
      '/ws/2/release-group?': fixture('search-release-groups-ok-computer'),
    });
    const titles = await provider.search({ mediaType: 'music', text: 'ok computer', year: 1997 });
    expect(titles.map((title) => title.year)).toEqual([1997, 2021, 2012]);
  });

  it('gives albums with their artist credit', async () => {
    const { provider } = fake({
      '/ws/2/release-group?': fixture('search-release-groups-ok-computer'),
    });
    const albums = await provider.searchAlbums('ok computer');
    expect(albums[0]).toMatchObject({
      artist: 'Lemaitre & RebMoe',
      artistIds: ['7bc012a7-c5cc-4e7a-9ca6-15db02bbcde4', '481ae6c0-d3cc-4ae7-9995-5850fbf15479'],
      primaryType: 'Single',
      secondaryTypes: [],
    });
    expect(albums[2]).toMatchObject({ artist: 'Quinton Sung', secondaryTypes: ['Remix'] });
  });

  it("escapes Lucene's operators, so a title is only words", async () => {
    const { provider, urls } = fake({ '/ws/2/release-group?': { 'release-groups': [] } });
    await provider.search({ mediaType: 'music', text: 'AC/DC: Back in Black (Live) AND NOT' });
    expect(urls[0]?.searchParams.get('query')).toBe(
      String.raw`ac\/dc\: back in black \(live\) and not`,
    );
  });

  it('answers for music only, and not for empty words', async () => {
    const { provider, fetch } = fake({});
    await expect(provider.search({ mediaType: 'film', text: 'OK Computer' })).resolves.toEqual([]);
    await expect(provider.search({ mediaType: 'music', text: '  ' })).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  describe('searching tracks', () => {
    const id = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
    const credit = (n: number, name: string) => [{ name, artist: { id: id(n), name } }];
    const release = (group: number, title: string, more: object = {}, types: object = {}) => ({
      id: id(900 + group),
      status: 'Official',
      'release-group': { id: id(group), title, 'primary-type': 'Album', ...types },
      ...more,
    });
    const recording = (n: number, title: string, releases: object[], more: object = {}) => ({
      id: id(500 + n),
      title,
      'artist-credit': credit(1, 'Paper Lanterns'),
      releases,
      ...more,
    });

    it('tells recordings of one song as one, its own albums first', async () => {
      const { provider, urls } = fake({
        '/ws/2/recording?': {
          recordings: [
            recording(1, 'Low Tide', [
              release(
                10,
                'Now 50',
                { date: '2018', 'artist-credit': credit(9, 'Various Artists') },
                { 'secondary-types': ['Compilation'] },
              ),
              release(11, 'Low Tide', { date: '2018-02' }, { 'primary-type': 'Single' }),
              release(13, 'Pier Bootleg', { status: 'Bootleg' }),
            ]),
            recording(2, 'low tide', [release(12, 'Glass Harbour', { date: '2019-05-03' })], {
              length: 214_400,
            }),
            recording(3, 'Low Tide', [], { 'artist-credit': credit(2, 'Someone Else') }),
          ],
        },
      });
      const found = await provider.searchTracks('Low Tide');
      expect(found).toHaveLength(1);
      expect(MetadataTrackMatchSchema.parse(found[0])).toEqual(found[0]);
      expect(found[0]).toMatchObject({
        title: 'Low Tide',
        artist: 'Paper Lanterns',
        lengthSeconds: 214,
      });
      expect(
        found[0]?.albums.map(({ title, artist }) => [title.title, title.year, artist]),
      ).toEqual([
        ['Glass Harbour', 2019, 'Paper Lanterns'],
        ['Low Tide', 2018, 'Paper Lanterns'],
        ['Now 50', 2018, 'Various Artists'],
      ]);
      expect(urls).toHaveLength(1);
      expect(urls[0]?.searchParams.get('limit')).toBe('100');
    });

    it('puts the song with the most editions first of equals', async () => {
      const { provider } = fake({
        '/ws/2/recording?': {
          recordings: [
            recording(1, 'Dawn', [release(10, 'Obscure')]),
            recording(2, 'Dawn', [release(11, 'Known'), release(12, 'Known Too')], {
              'artist-credit': credit(2, 'Well Known'),
            }),
          ],
        },
      });
      const found = await provider.searchTracks('dawn');
      expect(found.map(({ artist }) => artist)).toEqual(['Well Known', 'Paper Lanterns']);
    });

    it('puts what was asked for before longer titles, and knows other names of a song', async () => {
      const many = [release(10, 'One'), release(11, 'Two'), release(12, 'Three')];
      const { provider, urls } = fake({
        '/ws/2/recording?': {
          recordings: [
            recording(1, 'Don’t Stop (live)', many),
            recording(2, 'Don’t Stop', [release(13, 'Four')]),
            recording(3, '紅蓮華', [release(14, 'Five'), release(15, 'Six')]),
          ],
        },
      });
      const titles = async (text: string) =>
        (await provider.searchTracks(text)).map(({ title }) => title);
      expect((await titles('dont stop')).indexOf('Don’t Stop')).toBeLessThan(
        (await titles('dont stop')).indexOf('Don’t Stop (live)'),
      );
      expect(urls[0]?.searchParams.get('query')).toContain("recording:don't");
      const gurenge = await titles('gurenge');
      expect(gurenge).toContain('紅蓮華');
    });

    it('wants each word in the title or artist, and asks again without official releases', async () => {
      const { provider, urls } = fake({ '/ws/2/recording?': { recordings: [] } });
      await expect(provider.searchTracks(' Creep by AC/DC - ')).resolves.toEqual([]);
      const needed =
        '+video:false +(recording:creep alias:creep artist:creep) ' +
        '+(recording:ac\\/dc alias:ac\\/dc artist:ac\\/dc) ' +
        'recording:"creep by ac\\/dc \\-"^3 secondarytype:compilation^2 isrc:*^2 tag:*^2';
      expect(urls.map((url) => url.searchParams.get('query'))).toEqual([
        `+status:official ${needed}`,
        needed,
      ]);
      await expect(provider.searchTracks('  ')).resolves.toEqual([]);
      expect(urls).toHaveLength(2);
    });
  });

  it('searches artists', async () => {
    const { provider, urls } = fake({ '/ws/2/artist?': fixture('search-artists-radiohead') });
    const artists = await provider.searchArtists('Radiohead');
    expect(artists[0]).toEqual({
      id: radiohead,
      name: 'Radiohead',
      sortName: 'Radiohead',
      type: 'Group',
      country: 'GB',
      beginYear: 1991,
    });
    expect(artists[1]).toMatchObject({
      name: 'On a Friday',
      disambiguation: 'pre‐Radiohead group, until 1991',
    });
    expect(urls[0]?.pathname).toBe('/ws/2/artist');
  });

  it('gets an album with its cover from the Cover Art Archive', async () => {
    const { provider, urls } = fake({
      [`/ws/2/release-group/${okComputer}`]: fixture('release-group-b1392450'),
      [`/release-group/${okComputer}`]: fixture('cover-art-b1392450'),
    });
    const title = await provider.get(ref(okComputer));
    expect(title).toEqual({
      mediaType: 'music',
      title: 'OK Computer',
      year: 1997,
      releaseDate: '1997-05-21',
      alternativeTitles: [],
      externalIds: { musicbrainz: okComputer },
      posterUrl:
        'https://coverartarchive.org/release/30702389-5c67-4438-9ea0-2351c8de0f1d/43287476628-500.jpg',
    });
    expect(MetadataTitleSchema.safeParse(title).success).toBe(true);
    expect(urls.map((url) => url.host)).toEqual(['musicbrainz.org', 'coverartarchive.org']);
    await expect(provider.album(okComputer)).resolves.toMatchObject({
      artist: 'Radiohead',
      artistIds: [radiohead],
      primaryType: 'Album',
    });
  });

  it('gets an album without cover art', async () => {
    const { provider } = fake({
      [`/ws/2/release-group/${okComputer}`]: fixture('release-group-b1392450'),
    });
    const title = await provider.get(ref(okComputer));
    expect(title?.title).toBe('OK Computer');
    expect(title).not.toHaveProperty('posterUrl');
  });

  it('gets an album without its cover when the Cover Art Archive fails', async () => {
    const fetch = vi.fn((address: string) =>
      Promise.resolve(
        new URL(address).host === 'musicbrainz.org'
          ? Response.json(fixture('release-group-b1392450'))
          : new Response('Bad Gateway', { status: 502 }),
      ),
    );
    const provider = new MusicBrainzMetadataProvider({
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
    });
    const title = await provider.get(ref(okComputer));
    expect(title?.title).toBe('OK Computer');
    expect(title).not.toHaveProperty('posterUrl');
  });

  it("gives nothing for an album MusicBrainz doesn't have, or a reference it can't look up", async () => {
    const { provider, fetch } = fake({});
    await expect(provider.get(ref(missing))).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(provider.get(ref('1535'))).resolves.toBeUndefined();
    await expect(
      provider.get({ mediaType: 'film', source: 'musicbrainz', id: okComputer }),
    ).resolves.toBeUndefined();
    await expect(
      provider.get({ mediaType: 'music', source: 'tmdb', id: okComputer }),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("lists an album's editions", async () => {
    const { provider, urls } = fake({ '/ws/2/release?': fixture('releases-b1392450') });
    const releases = await provider.releases(okComputer);
    expect(releases).toHaveLength(6);
    for (const one of releases) expect(MetadataAlbumEditionSchema.parse(one)).toEqual(one);
    expect(releases.find((release) => release.id.startsWith('2629071c'))).toEqual({
      id: '2629071c-1d8f-43f1-be99-712d931e3bf1',
      title: 'OK Computer: OKNOTOK 1997 2017',
      status: 'Official',
      date: '2017-07-07',
      country: 'US',
      formats: ['CD', 'CD'],
      discCount: 2,
      trackCount: 23,
    });
    expect(urls[0]?.searchParams.get('release-group')).toBe(okComputer);
    expect(urls[0]?.searchParams.get('inc')).toBe('media');
  });

  it('reads every page of a long browse', async () => {
    const page = (offset: number) => ({
      'release-count': 150,
      releases: Array.from({ length: offset === 0 ? 100 : 50 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(offset + index).padStart(12, '0')}`,
        title: 'OK Computer',
        media: [],
      })),
    });
    const { provider, urls } = fake({ 'offset=100': page(100), 'offset=0': page(0) });
    await expect(provider.releases(okComputer)).resolves.toHaveLength(150);
    expect(urls.map((url) => url.searchParams.get('offset'))).toEqual(['0', '100']);
  });

  it('gets an edition with its track list', async () => {
    const { provider } = fake({ '/ws/2/release/2629071c': fixture('release-2629071c') });
    const release = await provider.release('2629071c-1d8f-43f1-be99-712d931e3bf1');
    expect(MetadataAlbumEditionDetailsSchema.parse(release)).toEqual(release);
    expect(release).toMatchObject({ artist: 'Radiohead', discCount: 2, trackCount: 23 });
    expect(release?.artistIds).toEqual([radiohead]);
    expect(release?.tracks[0]).toEqual({
      discNumber: 1,
      trackNumber: 1,
      number: '1',
      title: 'Airbag',
      lengthSeconds: 285,
      recordingId: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
    });
    expect(release?.tracks[12]).toMatchObject({
      discNumber: 2,
      trackNumber: 1,
      title: 'I Promise',
    });
  });

  it('gives the tracks of the edition that stands for the album', async () => {
    const { provider, urls } = fake({
      '/ws/2/release?': fixture('releases-b1392450'),
      '/ws/2/release/1834eae1': fixture('release-1834eae1'),
    });
    const children = await provider.getChildren(ref(okComputer));
    expect(MetadataChildrenSchema.safeParse(children).success).toBe(true);
    if (children?.kind !== 'tracks') throw new Error('expected tracks');
    expect(children.tracks).toHaveLength(12);
    expect(children.tracks[0]).toEqual({
      discNumber: 1,
      trackNumber: 1,
      title: 'Airbag',
      lengthSeconds: 284,
    });
    expect(children.tracks[11]).toMatchObject({
      discNumber: 1,
      trackNumber: 12,
      title: 'The Tourist',
    });
    // The first official single CD of the usual twelve tracks: the 1997 Japanese release.
    expect(urls[1]?.pathname).toBe('/ws/2/release/1834eae1-741b-3c03-9ca5-0df3decb43ea');
    expect(urls[1]?.searchParams.get('inc')).toBe('recordings+artist-credits');
  });

  it('gives no children for an album with no editions', async () => {
    const { provider } = fake({ '/ws/2/release?': { 'release-count': 0, releases: [] } });
    await expect(provider.getChildren(ref(okComputer))).resolves.toBeUndefined();
    await expect(provider.getChildren(ref(missing))).resolves.toBeUndefined();
  });

  it('gets an artist', async () => {
    const { provider } = fake({ [`/ws/2/artist/${radiohead}`]: fixture('artist-a74b1b7f') });
    await expect(provider.artist(radiohead)).resolves.toEqual({
      id: radiohead,
      name: 'Radiohead',
      sortName: 'Radiohead',
      type: 'Group',
      country: 'GB',
      beginYear: 1991,
    });
    await expect(provider.artist(missing)).resolves.toBeUndefined();
    await expect(provider.artist('radiohead')).resolves.toBeUndefined();
  });

  it("lists an artist's studio albums, oldest first", async () => {
    const { provider, urls } = fake({
      '/ws/2/release-group?': fixture('artist-release-groups-a74b1b7f'),
    });
    const albums = await provider.artistAlbums(radiohead);
    expect(canDescribeMusic(provider)).toBe(true);
    for (const album of albums) expect(MetadataAlbumSchema.parse(album)).toEqual(album);
    expect(albums.map((album) => [album.title.year, album.title.title])).toEqual([
      [1993, 'Pablo Honey'],
      [1994, 'The Bends'],
      [1997, 'OK Computer'],
      [2000, 'Kid A'],
    ]);
    expect(urls[0]?.searchParams.get('artist')).toBe(radiohead);
    expect(urls[0]?.searchParams.get('type')).toBe('album|ep');
  });

  it("lists an artist's other albums when asked, undated last", async () => {
    const { provider, urls } = fake({
      '/ws/2/release-group?': fixture('artist-release-groups-a74b1b7f'),
    });
    const albums = await provider.artistAlbums(radiohead, {
      types: ['single', 'album'],
      includeSecondary: true,
    });
    expect(albums.map((album) => album.title.title)).toEqual([
      'Pablo Honey',
      'The Bends',
      'OK Computer',
      'Kid A',
      'I Might Be Wrong: Live Recordings',
      'The Best Of',
      'Fond, but Not in Love: The B Sides',
    ]);
    expect(urls[0]?.searchParams.get('type')).toBe('album|single');
  });

  it('has nothing to discover', async () => {
    const { provider, fetch } = fake({});
    await expect(provider.discover()).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
