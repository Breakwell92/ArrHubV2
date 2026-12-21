import { MusicAlbumSchema, MusicArtistSchema, MusicTrackSchema } from '@arrhub/contracts';
import type {
  EpisodeId,
  MusicAlbum,
  MusicArtist,
  MusicArtistId,
  MusicTrack,
  TitleId,
} from '@arrhub/contracts';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { episodes } from '../schema/media.js';
import { musicAlbums, musicArtists, musicTracks } from '../schema/music.js';
import { applyPatch, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewMusicArtist = Omit<MusicArtist, 'id' | 'createdAt' | 'updatedAt'>;

export class MusicArtistRepository {
  constructor(private readonly context: Context) {}

  create(input: NewMusicArtist): MusicArtist {
    const now = this.context.now();
    const artist = MusicArtistSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: now,
      updatedAt: now,
    });
    this.context.db.insert(musicArtists).values(toRow(musicArtists, artist)).run();
    return artist;
  }

  get(id: MusicArtistId): MusicArtist | undefined {
    const row = this.context.db.select().from(musicArtists).where(eq(musicArtists.id, id)).get();
    return row && fromRow(MusicArtistSchema, row);
  }

  findByMusicBrainzId(musicbrainzId: string): MusicArtist | undefined {
    const row = this.context.db
      .select()
      .from(musicArtists)
      .where(eq(musicArtists.musicbrainzId, musicbrainzId))
      .get();
    return row && fromRow(MusicArtistSchema, row);
  }

  /** By sort name, else name, ignoring case. */
  list(filter: { monitored?: boolean } = {}): MusicArtist[] {
    return this.context.db
      .select()
      .from(musicArtists)
      .where(
        filter.monitored === undefined ? undefined : eq(musicArtists.monitored, filter.monitored),
      )
      .orderBy(sql`coalesce(sort_name, name) collate nocase`)
      .all()
      .map((row) => fromRow(MusicArtistSchema, row));
  }

  update(id: MusicArtistId, patch: Patch<NewMusicArtist>): MusicArtist | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = MusicArtistSchema.parse({
      ...applyPatch(current, patch),
      updatedAt: this.context.now(),
    });
    this.context.db
      .update(musicArtists)
      .set(toRow(musicArtists, next))
      .where(eq(musicArtists.id, id))
      .run();
    return next;
  }

  /** Their albums stay, without the link. */
  delete(id: MusicArtistId): boolean {
    return this.context.db.delete(musicArtists).where(eq(musicArtists.id, id)).run().changes > 0;
  }
}

export class MusicAlbumRepository {
  constructor(private readonly context: Context) {}

  /** Adds or replaces what the album keeps beyond its title. */
  set(album: MusicAlbum): MusicAlbum {
    const parsed = MusicAlbumSchema.parse(album);
    const row = toRow(musicAlbums, parsed);
    this.context.db
      .insert(musicAlbums)
      .values(row)
      .onConflictDoUpdate({ target: musicAlbums.titleId, set: row })
      .run();
    return parsed;
  }

  get(titleId: TitleId): MusicAlbum | undefined {
    const row = this.context.db
      .select()
      .from(musicAlbums)
      .where(eq(musicAlbums.titleId, titleId))
      .get();
    return row && fromRow(MusicAlbumSchema, row);
  }

  listByArtist(artistId: MusicArtistId): MusicAlbum[] {
    return this.context.db
      .select()
      .from(musicAlbums)
      .where(eq(musicAlbums.artistId, artistId))
      .all()
      .map((row) => fromRow(MusicAlbumSchema, row));
  }
}

export class MusicTrackRepository {
  constructor(private readonly context: Context) {}

  /** Adds or replaces each track's details. Its episode must be the title's. */
  set(tracks: readonly MusicTrack[]): MusicTrack[] {
    return this.context.db.transaction((tx) =>
      tracks.map((track) => {
        const parsed = MusicTrackSchema.parse(track);
        const row = toRow(musicTracks, parsed);
        tx.insert(musicTracks)
          .values(row)
          .onConflictDoUpdate({ target: musicTracks.episodeId, set: row })
          .run();
        return parsed;
      }),
    );
  }

  /** In the order of the album's episodes. */
  listByTitle(titleId: TitleId): MusicTrack[] {
    return this.context.db
      .select({ track: musicTracks })
      .from(musicTracks)
      .innerJoin(episodes, eq(episodes.id, musicTracks.episodeId))
      .where(eq(musicTracks.titleId, titleId))
      .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber))
      .all()
      .map(({ track }) => fromRow(MusicTrackSchema, track));
  }

  delete(episodeIds: readonly EpisodeId[]): void {
    if (episodeIds.length === 0) return;
    this.context.db.delete(musicTracks).where(inArray(musicTracks.episodeId, episodeIds)).run();
  }
}
