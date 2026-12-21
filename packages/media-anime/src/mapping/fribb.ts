import { MappingListError } from './anime-lists.js';

/**
 * One AniList entry's AniDB entry, from Fribb's anime-lists, and the TVDB placement it copies
 * from Anime-Lists, used when Anime-Lists itself has no entry for it.
 */
export interface AniListLink {
  anilistId: number;
  anidbId: number;
  tvdbId?: number;
  tvdbSeason?: number;
  tvdbOffset?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const positive = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined;

const whole = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) ? (value as number) : undefined;

const tvdbOf = (value: unknown): unknown => (isRecord(value) ? value.tvdb : undefined);

/**
 * Fribb's `anime-list-mini.json` or `anime-list-full.json`: an array with one object for each
 * AniDB entry. Entries without both an AniList and an AniDB id are left out, as are fields that
 * aren't the numbers they should be.
 */
export function parseFribbList(json: unknown): AniListLink[] {
  if (!Array.isArray(json)) throw new MappingListError("Fribb's list is not an array");
  return json.flatMap((entry): AniListLink[] => {
    if (!isRecord(entry)) return [];
    const anilistId = positive(entry.anilist_id);
    const anidbId = positive(entry.anidb_id);
    if (anilistId === undefined || anidbId === undefined) return [];
    const tvdbId = positive(entry.tvdb_id);
    const tvdbSeason = whole(tvdbOf(entry.season));
    const tvdbOffset = whole(tvdbOf(entry.episode_offset));
    return [
      {
        anilistId,
        anidbId,
        ...(tvdbId !== undefined && { tvdbId }),
        ...(tvdbSeason !== undefined && tvdbSeason >= 0 && { tvdbSeason }),
        ...(tvdbOffset !== undefined && { tvdbOffset }),
      },
    ];
  });
}
