import { MediaTypeSchema, TitleStatusSchema } from '@arrhub/contracts';
import type {
  LanguagePreference,
  LanguageSettings,
  LibraryTitle,
  LibraryTitleDetail,
  MediaType,
} from '@arrhub/contracts';
import { z } from 'zod';
import { defineTool, jsonReply } from '../registry/tool.js';

/*
 * TMDB: films' and series' names, years, overviews, images, ratings, original language and
 * alternative titles come from TMDB, so none of them is sent, and the list is not sorted or
 * searched by them. A title is its ArrHub id. Only an anime may carry a name: anime are only ever
 * looked up at AniList (Sonarr imports skip them), so an anime with an AniList id has its name from
 * AniList. Folder names are not sent either: ArrHub, like Radarr and Sonarr, names a title's
 * folder after its TMDB name, so a folder name can't be told apart from TMDB data. Episode counts
 * are left out for the same reason; the status says whether anything is missing.
 *
 * The language status is built from the files' verdicts (ArrHub's own checks of the user's files)
 * and the title's preference (the user's setting).
 */

export interface LibraryLanguage {
  /** The preference that applies, and whether the title sets it or follows the default. */
  pref: LanguagePreference;
  prefFrom: 'title' | 'default';
  files: number;
  /** Files whose language was checked, and what the checks found across them. */
  checked: number;
  audio: string[];
  subs: string[];
  /** The least sure check, 0 to 1. */
  minConf?: number;
}

export interface LibraryItem {
  id: LibraryTitle['id'];
  type: MediaType;
  status: LibraryTitle['status'];
  monitored: boolean;
  /** Only for anime: the name from AniList. */
  name?: string;
  nameFrom?: 'anilist';
  lang: LibraryLanguage;
}

/** The anime's AniList name. Undefined for anything else, whose name is TMDB's. */
export const aniListName = (title: LibraryTitle): string | undefined =>
  title.mediaType === 'anime' && title.externalIds.anilist !== undefined ? title.title : undefined;

const languageOf = (detail: LibraryTitleDetail, settings: LanguageSettings): LibraryLanguage => {
  const verdicts = detail.files.flatMap((file) => (file.verdict ? [file.verdict] : []));
  const fallback = detail.mediaType === 'anime' ? settings.animeDefault : settings.libraryDefault;
  const minConf = verdicts.length
    ? Math.round(Math.min(...verdicts.map((verdict) => verdict.confidence)) * 100) / 100
    : undefined;
  return {
    pref: detail.languagePreference ?? fallback,
    prefFrom: detail.languagePreference === undefined ? 'default' : 'title',
    files: detail.files.length,
    checked: verdicts.length,
    audio: [...new Set(verdicts.flatMap((verdict) => verdict.audioLanguages))],
    subs: [...new Set(verdicts.flatMap((verdict) => verdict.subtitleLanguages))],
    ...(minConf !== undefined && { minConf }),
  };
};

export default defineTool({
  name: 'get_library',
  title: 'Library',
  description:
    'Titles in the library by ArrHub id: downloaded (owned), wanted (monitored and missing ' +
    'something) or missing (not looked for), with their language preference and what the checks ' +
    "of their files found. Film and series names aren't given: ask the user which title they " +
    'mean. Anime have their AniList name. Newest first. Changes nothing.',
  input: z.object({
    mediaType: z.array(MediaTypeSchema).optional(),
    status: z.array(TitleStatusSchema).optional(),
    page: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  sources: ['arrhub', 'anilist', 'files', 'user'],
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async ({ mediaType, status, page, limit }, { api, mcp }) => {
    const signal = mcp.mcpReq.signal;
    const [list, settings] = await Promise.all([
      api.library.list({
        query: {
          page,
          pageSize: limit,
          sort: '-createdAt',
          ...(mediaType && { mediaType }),
          ...(status && { status }),
        },
        signal,
      }),
      api.language.getSettings({ signal }),
    ]);
    const details = await Promise.all(
      list.items.map((title) => api.library.get({ params: { titleId: title.id }, signal })),
    );
    const items = list.items.map((title, index): LibraryItem => {
      const name = aniListName(title);
      const detail = details[index] as LibraryTitleDetail;
      return {
        id: title.id,
        type: title.mediaType,
        status: title.status,
        monitored: title.monitored,
        ...(name !== undefined && { name, nameFrom: 'anilist' as const }),
        lang: languageOf(detail, settings),
      };
    });
    return jsonReply({ total: list.total, page, items });
  },
});
