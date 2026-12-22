import type { Episode, EpisodeId, MediaFile, MediaFileId, MusicTrack } from '@arrhub/contracts';

/** One track as the album shows it. */
export interface TrackRow {
  episodeId: EpisodeId;
  /** As printed, such as A1 on vinyl, or its place on its disc. */
  number: string;
  name: string;
  /** The track's own credit, when it isn't the album's. */
  credit?: string | undefined;
  lengthSeconds?: number | undefined;
  downloaded: boolean;
  /** Its file, once downloaded. */
  fileId?: MediaFileId | undefined;
  /** Whether browsers can play that file. */
  playable: boolean;
  monitored: boolean;
}

// What no browser plays. The rest may still fail in some, such as ALAC outside Safari, and then the
// player says so.
const unplayable = /\.(?:ape|dff|dsf|wma|wv)$/i;

export const isPlayable = ({ path }: Pick<MediaFile, 'path'>): boolean => !unplayable.test(path);

export interface Disc {
  number: number;
  tracks: TrackRow[];
}

/**
 * An album's tracks, by disc. The tracks come from the album's details; their names and whether
 * they are wanted from its episodes, and whether they are downloaded from its files. Without
 * details, each episode is a track on one disc.
 */
export const discsOf = (
  episodes: readonly Episode[],
  files: readonly MediaFile[],
  tracks: readonly MusicTrack[],
): Disc[] => {
  const held = new Map(files.flatMap((file) => file.episodeIds.map((id) => [id, file] as const)));
  const details = new Map(tracks.map((track) => [track.episodeId, track]));
  const discs = new Map<number, TrackRow[]>();
  const ordered = [...episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);
  for (const episode of ordered) {
    const track = details.get(episode.id);
    const disc = track?.discNumber ?? 1;
    const file = held.get(episode.id);
    const rows = discs.get(disc) ?? [];
    rows.push({
      episodeId: episode.id,
      number: track?.number ?? String(track?.trackNumber ?? episode.episodeNumber),
      name: episode.title ?? `Track ${String(episode.episodeNumber)}`,
      credit: track?.artistCredit,
      lengthSeconds: track?.lengthSeconds ?? undefined,
      downloaded: file !== undefined,
      fileId: file?.id,
      playable: file !== undefined && isPlayable(file),
      monitored: episode.monitored,
    });
    discs.set(disc, rows);
  }
  return [...discs.entries()]
    .sort(([a], [b]) => a - b)
    .map(([number, rows]) => ({ number, tracks: rows }));
};

/** The whole album's length, when every track's is known. */
export const albumLength = (discs: readonly Disc[]): number | undefined => {
  const rows = discs.flatMap(({ tracks }) => tracks);
  if (rows.length === 0 || rows.some(({ lengthSeconds }) => lengthSeconds === undefined)) {
    return undefined;
  }
  return rows.reduce((total, { lengthSeconds = 0 }) => total + lengthSeconds, 0);
};

/** One track in the player. */
export interface QueueTrack {
  fileId: MediaFileId;
  name: string;
  artist?: string | undefined;
  lengthSeconds?: number | undefined;
}

/** The tracks that can be played, in order. A file that holds several tracks is there once. */
export const queueOf = (discs: readonly Disc[], artist?: string): QueueTrack[] => {
  const queue = new Map<MediaFileId, QueueTrack>();
  for (const { fileId, playable, name, credit, lengthSeconds } of discs.flatMap(
    ({ tracks }) => tracks,
  )) {
    if (!fileId || !playable || queue.has(fileId)) continue;
    queue.set(fileId, { fileId, name, artist: credit ?? artist, lengthSeconds });
  }
  return [...queue.values()];
};
