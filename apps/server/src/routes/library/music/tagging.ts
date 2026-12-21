import type { ImportResult } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { canTag, discCount, tagsOf, writeTrackTags } from '@arrhub/media-music';
import type { FastifyBaseLogger } from 'fastify';

/**
 * Writes MusicBrainz's tags into the files of an imported album, and records their new sizes.
 * Files of formats without a tag writer, and files that are no track, are left as they are. A
 * file that can't be tagged is logged and kept.
 */
export async function tagImport(
  database: Database,
  result: ImportResult,
  log: FastifyBaseLogger,
): Promise<number> {
  const album = database.titles.get(result.titleId);
  if (album?.mediaType !== 'music') return 0;
  const details = database.musicAlbums.get(album.id);
  const tracks = database.musicTracks.listByTitle(album.id);
  const episodes = new Map(database.episodes.listByTitle(album.id).map((e) => [e.id, e]));
  const discs = discCount({ tracks });
  const albumArtist = details?.artistCredit ?? 'Unknown Artist';
  let tagged = 0;

  for (const { destinationPath } of result.files) {
    if (!canTag(destinationPath)) continue;
    const file = database.files.findByPath(destinationPath);
    const track = tracks.find(({ episodeId }) => file?.episodeIds.includes(episodeId));
    if (file === undefined || track === undefined) continue;
    const title = episodes.get(track.episodeId)?.title;
    const tags = tagsOf({
      album,
      albumArtist,
      ...(details && { albumArtistIds: details.artistMusicbrainzIds }),
      ...(details?.editionId !== undefined && { editionId: details.editionId }),
      trackCount: tracks.filter(({ discNumber }) => discNumber === track.discNumber).length,
      discCount: discs,
      track: {
        discNumber: track.discNumber,
        trackNumber: track.trackNumber,
        ...(title !== undefined && { title }),
        ...(track.artistCredit !== undefined && { artist: track.artistCredit }),
        ...(track.recordingId !== undefined && { recordingId: track.recordingId }),
      },
    });
    try {
      const written = await writeTrackTags(destinationPath, tags);
      if (written.tagged) {
        database.files.update(file.id, { sizeBytes: written.sizeBytes });
        tagged += 1;
      }
    } catch (error) {
      log.warn({ err: error, path: destinationPath }, 'the track could not be tagged');
    }
  }
  return tagged;
}
