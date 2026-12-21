import { EpisodeSchema, TitleSchema } from '@arrhub/contracts';
import type { EpisodeId, LibraryItem, MusicTrack, Title, TitleId } from '@arrhub/contracts';
import type { AlbumFacts } from '../album.js';

const titleId = '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90' as TitleId;
const at = '2026-12-20T10:00:00.000Z';

/** A made-up album for tests: discs of named tracks, numbered across the album. */
export const albumItem = (
  title: Partial<Title> & Pick<Title, 'title'>,
  discs: readonly (readonly string[])[] = [],
  artist?: string,
): { item: LibraryItem; facts: AlbumFacts } => {
  const tracks: MusicTrack[] = [];
  const episodes = discs.flatMap((names, disc) =>
    names.map((name, index) => {
      const position = discs.slice(0, disc).reduce((total, d) => total + d.length, 0) + index + 1;
      const id = `00000000-0000-4000-8000-${String(position).padStart(12, '0')}` as EpisodeId;
      tracks.push({ episodeId: id, titleId, discNumber: disc + 1, trackNumber: index + 1 });
      return EpisodeSchema.parse({
        id,
        titleId,
        seasonNumber: 1,
        episodeNumber: position,
        title: name,
        monitored: true,
        createdAt: at,
        updatedAt: at,
      });
    }),
  );
  return {
    item: {
      title: TitleSchema.parse({
        id: titleId,
        mediaType: 'music',
        alternativeTitles: [],
        externalIds: { musicbrainz: 'b1392450-e666-3926-a536-22c65f834433' },
        monitored: true,
        waitForMatch: false,
        languagePreference: 'any',
        createdAt: at,
        updatedAt: at,
        ...title,
      }),
      episodes,
    },
    facts: { ...(artist !== undefined && { artist }), tracks },
  };
};
