import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MetadataTitleSchema, PluginError } from '@arrhub/contracts';
import type {
  LibraryTitleDetail,
  MetadataAlbumEditionDetails,
  MusicAlbumDetail,
  MusicArtistDetail,
  MusicTrackLookup,
  Problem,
  SearchTarget,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { readFlacComments } from '@arrhub/media-music';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureContext } from '../../../app/feature.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import { createLibraryFeature } from '../index.js';
import { tracksJob } from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// Made-up artists and albums, with ids shaped like MusicBrainz's.
const lanterns = '11111111-1111-4111-8111-111111111111';
const groupId = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const editionId = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;

const album = (
  n: number,
  title: string,
  year: number,
  primaryType = 'Album',
  secondary: string[] = [],
) => ({
  title: MetadataTitleSchema.parse({
    mediaType: 'music',
    title,
    year,
    alternativeTitles: [],
    externalIds: { musicbrainz: groupId(n) },
  }),
  album: {
    artist: 'Paper Lanterns',
    artistIds: [lanterns],
    primaryType,
    secondaryTypes: secondary,
  },
});
const edition = (
  n: number,
  title: string,
  tracks: [number, string][],
): MetadataAlbumEditionDetails => ({
  id: editionId(n),
  title,
  status: 'Official',
  date: '2019-05-03',
  formats: ['CD'],
  discCount: Math.max(...tracks.map(([disc]) => disc)),
  trackCount: tracks.length,
  artist: 'Paper Lanterns',
  artistIds: [lanterns],
  tracks: tracks.map(([discNumber, name], index) => ({
    discNumber,
    trackNumber: tracks.slice(0, index).filter(([disc]) => disc === discNumber).length + 1,
    title: name,
    lengthSeconds: 200,
    recordingId: `44444444-4444-4444-8444-${String(index + 1).padStart(12, '0')}`,
  })),
});

const start = async ({ musicbrainz = true } = {}) => {
  const metadata = new FakeMetadataProvider({
    id: 'musicbrainz',
    artists: [{ id: lanterns, name: 'Paper Lanterns', sortName: 'Lanterns, Paper', country: 'GB' }],
    entries: [
      {
        ...album(1, 'Glass Harbour', 2019),
        editions: [
          edition(1, 'Glass Harbour', [
            [1, 'Low Tide'],
            [1, 'Lanterns'],
            [2, 'Harbour Lights'],
          ]),
        ],
      },
      { ...album(2, 'First Light', 2016), editions: [edition(2, 'First Light', [[1, 'Dawn']])] },
      album(3, 'Live at the Pier', 2020, 'Album', ['Live']),
      album(4, 'Low Tide', 2018, 'Single'),
    ],
  });
  let context: FeatureContext | undefined;
  const searches: SearchTarget[] = [];
  const features: Record<string, Feature> = {
    library: createLibraryFeature({ search: (target) => searches.push(target) }),
    probe: (given) => {
      context = given;
    },
  };
  if (musicbrainz) {
    features['metadata-musicbrainz'] = (given) => {
      given.registry.metadata.register(metadata);
    };
  }
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
    };
  };
  /** Runs the job that fetches tracks, until the check passes. */
  const fill = async (check: () => void) => {
    context?.jobs.runNow(tracksJob);
    await vi.waitFor(check);
  };
  return { ...server, metadata, searches, send, fill, context: () => context };
};

describe('adding an album', () => {
  it('stores its tracks as episodes of season 1, with their discs', async () => {
    const { send, database, context } = await start();
    expect(context()?.registry.mediaTypes.get('music')?.id).toBe('music');

    const added = await send('POST', '/api/library', {
      mediaType: 'music',
      externalIds: { musicbrainz: groupId(1) },
    });
    expect(added.status).toBe(201);
    const detail = added.body as LibraryTitleDetail;
    expect(detail).toMatchObject({
      mediaType: 'music',
      title: 'Glass Harbour',
      status: 'wanted',
      languagePreference: 'any',
    });
    expect(detail.seasons).toMatchObject([{ seasonNumber: 1, episodeCount: 3 }]);
    expect(
      detail.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.title, e.airDate]),
    ).toEqual([
      [1, 1, 'Low Tide', '2019-01-01'],
      [1, 2, 'Lanterns', '2019-01-01'],
      [1, 3, 'Harbour Lights', '2019-01-01'],
    ]);

    const albumDetail = await send('GET', `/api/music/albums/${detail.id}`);
    expect(albumDetail.status).toBe(200);
    const { album: stored, tracks } = albumDetail.body as MusicAlbumDetail;
    expect(stored).toMatchObject({
      artistCredit: 'Paper Lanterns',
      artistMusicbrainzIds: [lanterns],
      editionId: editionId(1),
      primaryType: 'Album',
    });
    expect(tracks.map(({ discNumber, trackNumber }) => [discNumber, trackNumber])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(database.titles.list({ mediaType: 'music' })).toHaveLength(1);
  });

  it('refuses one already there, one without a MusicBrainz id, and one MusicBrainz lacks', async () => {
    const { send } = await start();
    const body = { mediaType: 'music', externalIds: { musicbrainz: groupId(1) } };
    expect((await send('POST', '/api/library', body)).status).toBe(201);
    expect((await send('POST', '/api/library', body)).status).toBe(409);
    expect(
      (await send('POST', '/api/library', { mediaType: 'music', externalIds: {} })).status,
    ).toBe(400);
    const missing = await send('POST', '/api/library', {
      mediaType: 'music',
      externalIds: { musicbrainz: groupId(99) },
    });
    expect(missing.status).toBe(404);
  });

  it('answers 502 when MusicBrainz is not set up or fails', async () => {
    const off = await start({ musicbrainz: false });
    const body = { mediaType: 'music', externalIds: { musicbrainz: groupId(1) } };
    expect((await off.send('POST', '/api/library', body)).status).toBe(502);
    const failing = await start();
    failing.metadata.fail('album', new PluginError('rate_limited', 'MusicBrainz is busy'));
    expect(await failing.send('POST', '/api/library', body)).toMatchObject({
      status: 503,
      body: { title: 'MusicBrainz is busy' } satisfies Partial<Problem>,
    });
  });
});

describe('artists', () => {
  it('adds an artist with their studio albums, then fetches the tracks', async () => {
    const { send, fill, searches, database } = await start();
    const lookup = await send('GET', '/api/music/lookup/artists?text=lanterns');
    expect(lookup).toMatchObject({
      status: 200,
      body: { items: [{ id: lanterns, name: 'Paper Lanterns' }] },
    });

    const added = await send('POST', '/api/music/artists', {
      musicbrainzId: lanterns,
      monitorAlbums: 'future',
      searchNow: true,
    });
    expect(added.status).toBe(201);
    const artist = added.body as MusicArtistDetail;
    expect(artist).toMatchObject({
      name: 'Paper Lanterns',
      monitored: true,
      albumTypes: ['album', 'ep'],
    });
    // Oldest first; no live album and no single. Both are out, so neither is wanted.
    expect(artist.albums.map(({ title, monitored }) => [title, monitored])).toEqual([
      ['First Light', false],
      ['Glass Harbour', false],
    ]);
    expect(database.episodes.listByTitle(artist.albums[0]?.id ?? ('' as never))).toEqual([]);

    const [first] = artist.albums;
    await fill(() => {
      expect(
        database.episodes.listByTitle(first?.id ?? ('' as never)).map(({ title }) => title),
      ).toEqual(['Dawn']);
    });
    // Only monitored albums are searched.
    expect(searches).toEqual([]);

    expect((await send('POST', '/api/music/artists', { musicbrainzId: lanterns })).status).toBe(
      409,
    );
    const lookedUp = await send('GET', '/api/music/lookup/artists?text=lanterns');
    expect(lookedUp.body).toMatchObject({ items: [{ artistId: artist.id }] });

    const list = await send('GET', '/api/music/artists');
    expect(list.body).toMatchObject({
      items: [{ id: artist.id, albumCount: 2, downloadedCount: 0 }],
    });

    const changed = await send('PATCH', `/api/music/artists/${artist.id}`, {
      includeSecondary: true,
      monitored: false,
    });
    expect(changed.body).toMatchObject({ includeSecondary: true, monitored: false });
    const refreshed = await send('POST', `/api/music/artists/${artist.id}/refresh`);
    expect((refreshed.body as MusicArtistDetail).albums.map(({ title }) => title)).toEqual([
      'First Light',
      'Glass Harbour',
      'Live at the Pier',
    ]);

    expect((await send('DELETE', `/api/music/artists/${artist.id}`)).status).toBe(204);
    expect(database.titles.list({ mediaType: 'music' })).toEqual([]);
    expect((await send('GET', `/api/music/artists/${artist.id}`)).status).toBe(404);
  });

  it('searches monitored albums once their tracks are in, and files an album already there', async () => {
    const { send, fill, searches } = await start();
    const single = await send('POST', '/api/library', {
      mediaType: 'music',
      externalIds: { musicbrainz: groupId(1) },
    });
    const added = await send('POST', '/api/music/artists', {
      musicbrainzId: lanterns,
      searchNow: true,
    });
    const artist = added.body as MusicArtistDetail;
    expect(artist.albums.map(({ id }) => id)).toContain((single.body as LibraryTitleDetail).id);
    const firstLight = artist.albums.find(({ title }) => title === 'First Light');
    await fill(() => {
      expect(searches).toEqual([{ titleId: firstLight?.id }]);
    });
  });
});

describe('looking up a track', () => {
  it('gives the album it is on, and marks one already in the library', async () => {
    const { send } = await start();
    const lookup = async () =>
      (await send('GET', '/api/music/lookup/tracks?text=low%20tide')).body as {
        items: MusicTrackLookup[];
      };
    const { items } = await lookup();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Low Tide', artist: 'Paper Lanterns' });
    expect(items[0]?.albums[0]?.title.title).toBe('Glass Harbour');
    expect(items[0]?.albums[0]).not.toHaveProperty('titleId');

    const added = await send('POST', '/api/library', {
      mediaType: 'music',
      externalIds: { musicbrainz: groupId(1) },
    });
    expect((await lookup()).items[0]?.albums[0]?.titleId).toBe(
      (added.body as LibraryTitleDetail).id,
    );
  });

  it('answers 502 when MusicBrainz is not set up', async () => {
    const { send } = await start({ musicbrainz: false });
    expect((await send('GET', '/api/music/lookup/tracks?text=dawn')).status).toBe(502);
  });
});

describe('tags', () => {
  it('writes MusicBrainz tags into an imported FLAC through a new file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-music-'));
    cleanups.push(() => rm(folder, { recursive: true, force: true }));
    const { send, database, context } = await start();
    const detail = (
      await send('POST', '/api/library', {
        mediaType: 'music',
        externalIds: { musicbrainz: groupId(1) },
      })
    ).body as LibraryTitleDetail;

    // A FLAC file of just its STREAMINFO block, then bytes standing for audio.
    const flac = Uint8Array.of(
      0x66,
      0x4c,
      0x61,
      0x43,
      0x80,
      0,
      0,
      34,
      ...new Array<number>(34).fill(1),
      0xff,
      0xf8,
    );
    const path = join(folder, '3-01 - Harbour Lights.flac');
    await writeFile(path, flac);
    const third = detail.episodes[2];
    const file = database.files.create({
      titleId: detail.id,
      episodeIds: third ? [third.id] : [],
      path,
      sizeBytes: flac.length,
    });
    context()?.events.publish({
      type: 'import_done',
      result: {
        id: '55555555-5555-4555-8555-555555555555',
        downloadItemId: '66666666-6666-4666-8666-666666666666',
        titleId: detail.id,
        status: 'imported',
        files: [{ sourcePath: path, destinationPath: path, sizeBytes: flac.length }],
        createdAt: '2026-12-21T10:00:00.000Z',
      },
    } as never);
    await vi.waitFor(() => {
      expect(database.files.get(file.id)?.sizeBytes).toBeGreaterThan(flac.length);
    });
    const comments = readFlacComments(await readFile(path));
    expect(comments).toEqual(
      expect.arrayContaining([
        'TITLE=Harbour Lights',
        'ARTIST=Paper Lanterns',
        'ALBUM=Glass Harbour',
        'TRACKNUMBER=1',
        'TRACKTOTAL=1',
        'DISCNUMBER=2',
        'DISCTOTAL=2',
        'DATE=2019',
        `MUSICBRAINZ_ALBUMID=${editionId(1)}`,
        `MUSICBRAINZ_RELEASEGROUPID=${groupId(1)}`,
        `MUSICBRAINZ_ARTISTID=${lanterns}`,
      ]),
    );
  });
});
