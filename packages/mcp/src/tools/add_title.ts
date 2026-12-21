import {
  CandidateHandleSchema,
  LanguagePreferenceSchema,
  MediaTypeSchema,
  problemTypes,
} from '@arrhub/contracts';
import type {
  ExternalIds,
  LanguagePreference,
  LibraryTitleDetail,
  MediaType,
  Problem,
  QualityProfile,
} from '@arrhub/contracts';
import { z } from 'zod';
import { invalidInputs, refusal } from '../guards/refusal.js';
import { confirm } from '../registry/confirm.js';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';
import { scrubText } from './explain_release.js';
import { aniListName } from './get_library.js';

/*
 * TMDB: adding needs a metadata id, and for a film or series that is usually TMDB's. The model
 * passes the ids it has from the user, or from a tool that answers ids only. The server then looks
 * the title up, but nothing it finds comes back: not in the confirmation, which goes to the client
 * and so may reach the model, and not in the answer. Both are built from the user's own words
 * (`asked`), the ids as given, the media type, and the quality profile's name and language
 * preference, which are the user's settings. The answer names the title by its ArrHub id, and an
 * anime by its AniList name too, as get_library does. The server's refusals can name the title,
 * so they are put in words here instead.
 *
 * A film or series that find_title found comes as a candidate handle in place of ids. The server
 * keeps what the handle stands for; the tool asks it for the ids and passes them on to the add,
 * and neither they nor anything else of the handle's goes back to the model. The confirmation
 * names the handle, and the app shows the person its name.
 *
 * add_title always asks the person to confirm: "grab when confident" is about grabs, not adds.
 */

const preferenceWords: Record<LanguagePreference, string> = {
  english_required: 'English required',
  english_preferred: 'English preferred',
  original_preferred: 'original language preferred',
  any: 'any language',
};

const typeWords: Record<MediaType, string> = {
  film: 'film',
  series: 'series',
  anime: 'anime',
  music: 'music',
  game: 'game',
};

const IdsSchema = z
  .object({
    tmdb: z.string().trim().min(1).max(20).optional().describe('For a film or series'),
    tvdb: z.string().trim().min(1).max(20).optional().describe('For a series'),
    imdb: z
      .string()
      .trim()
      .regex(/^tt\d+$/, 'an IMDb id is like tt0133093')
      .optional(),
    anilist: z.string().trim().min(1).max(20).optional().describe('Needed for anime'),
  })
  .refine((ids) => Object.values(ids).some((id) => id !== undefined), 'give at least one id');

const addRefusal = (problem: Problem): string | undefined => {
  if (problem.type === problemTypes.alreadyInLibrary || problem.status === 409) {
    return 'Not added: that title is already in the library. get_library lists it.';
  }
  const inputs = invalidInputs(problem);
  if (inputs !== undefined) return `Not added: ${inputs}`;
  switch (problem.status) {
    case 400:
      return 'Not added: the ids do not fit that media type. Anime need an AniList id.';
    case 404:
      return 'Not added: no title has that id. Check it with the user.';
    case 502:
      return 'Not added: the metadata provider did not answer. Try again later.';
    default:
      return undefined;
  }
};

/** What the server would refuse for lack of an id, checked before the user is asked. */
const missingId = (mediaType: MediaType, ids: z.output<typeof IdsSchema>): string | undefined => {
  if (mediaType === 'anime' && ids.anilist === undefined) return 'an anime needs an AniList id';
  if (mediaType === 'film' && ids.tmdb === undefined && ids.imdb === undefined) {
    return 'a film needs a TMDB or IMDb id';
  }
  if (mediaType === 'series' && !ids.tmdb && !ids.tvdb && !ids.imdb) {
    return 'a series needs a TMDB, TVDB or IMDb id';
  }
  return undefined;
};

/** The profile the user named, by id or name. */
const findProfile = (profiles: readonly QualityProfile[], wanted: string) => {
  const key = wanted.trim().toLowerCase();
  return profiles.find(({ id, name }) => id === wanted.trim() || name.toLowerCase() === key);
};

const sourceWords: Record<string, string> = {
  tmdb: 'TMDB',
  tvdb: 'TVDB',
  imdb: 'IMDb',
  anilist: 'AniList',
};

const handleRefusal = (problem: Problem): string | undefined =>
  problem.status === 404
    ? 'Not added: that candidate handle has expired or never existed. Look the title up again ' +
      'with find_title.'
    : undefined;

const idWords = (ids: z.output<typeof IdsSchema>) =>
  Object.entries(ids)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([source, id]) => `${sourceWords[source] ?? source} id ${id}`)
    .join(', ');

export default defineTool({
  name: 'add_title',
  title: 'Add a title',
  description:
    'Adds a film, series or anime to the library by its metadata id (TMDB, TVDB, IMDb, or ' +
    'AniList for anime), or a film or series by the candidate handle find_title gave, with a ' +
    'quality profile and a language preference. Use ids the user gave. Put what the user ' +
    'called the title in `asked`, in their words. Asks the user to confirm first. Answers the ' +
    'ArrHub title id.',
  input: z.object({
    mediaType: MediaTypeSchema.extract(['film', 'series', 'anime']),
    ids: IdsSchema.optional().describe('The ids, unless a candidate handle is given'),
    candidate: CandidateHandleSchema.optional().describe(
      'A film or series handle from find_title, in place of ids',
    ),
    asked: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("The title as the user named it, in the user's words, shown when asking"),
    qualityProfile: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("A quality profile's name or id. Left out, the type's default"),
    languagePreference: LanguagePreferenceSchema.optional().describe(
      "Left out, the type's default from the language settings",
    ),
    searchNow: z.boolean().default(false).describe('Search for it at once, as the web UI can'),
  }),
  sources: ['user', 'arrhub', 'anilist'],
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  run: async (input, { api, mcp }) => {
    const signal = mcp.mcpReq.signal;
    if (input.candidate !== undefined && input.ids !== undefined) {
      return errorReply('Not added: give a candidate handle or ids, not both.');
    }
    if (input.candidate === undefined && input.ids === undefined) {
      return errorReply('Not added: give the ids, or a candidate handle from find_title.');
    }
    if (input.candidate !== undefined && input.mediaType === 'anime') {
      return errorReply('Not added: anime are added by AniList id, not by a candidate handle.');
    }
    if (input.ids !== undefined) {
      const missing = missingId(input.mediaType, input.ids);
      if (missing !== undefined) return errorReply(`Not added: ${missing}. Ask the user for it.`);
    }
    // The ids a handle stands for. They go to the add, and never back to the model.
    let externalIds: ExternalIds;
    if (input.candidate !== undefined) {
      try {
        const found = await api.discovery.candidate({
          params: { handle: input.candidate },
          signal,
        });
        if (found.mediaType !== input.mediaType) {
          return errorReply(
            `Not added: that handle is a ${typeWords[found.mediaType]}, not a ` +
              `${typeWords[input.mediaType]}.`,
          );
        }
        externalIds = found.externalIds;
      } catch (error) {
        const reply = refusal(error, handleRefusal);
        if (reply) return reply;
        throw error;
      }
    } else {
      externalIds = input.ids ?? {};
    }
    const named =
      input.candidate !== undefined
        ? `the candidate ${input.candidate}, which the app shows`
        : idWords(input.ids ?? {});
    const [profiles, settings, language] = await Promise.all([
      api.quality.listProfiles({ query: { pageSize: 200 }, signal }),
      api.settings.get({ signal }),
      api.language.getSettings({ signal }),
    ]);
    let profile: QualityProfile | undefined;
    if (input.qualityProfile !== undefined) {
      profile = findProfile(profiles.items, input.qualityProfile);
      if (!profile) {
        const names = profiles.items.map(({ name }) => name).join(', ');
        return errorReply(
          `No quality profile is called that. The profiles are: ${names || 'none yet'}.`,
        );
      }
    } else {
      const fallback = settings.defaultQualityProfiles[input.mediaType];
      profile = profiles.items.find(({ id }) => id === fallback);
    }
    const preference =
      input.languagePreference ??
      (input.mediaType === 'anime' ? language.animeDefault : language.libraryDefault);

    const asked = scrubText(input.asked, [], 120);
    const confirmed = confirm(
      mcp,
      `Add the ${typeWords[input.mediaType]} "${asked}" (${named}) to the library, ` +
        `with the quality profile ${profile ? `"${profile.name}"` : 'the server chooses'} and ` +
        `${preferenceWords[preference]}${input.languagePreference === undefined ? ' (the default)' : ''}` +
        `${input.searchNow ? ', and search for it now' : ''}? Check the id is the one you mean.`,
    );
    if (confirmed !== true) return confirmed;

    let added: LibraryTitleDetail;
    try {
      added = await api.library.add({
        body: {
          mediaType: input.mediaType,
          externalIds,
          ...(profile && { qualityProfileId: profile.id }),
          ...(input.languagePreference !== undefined && {
            languagePreference: input.languagePreference,
          }),
          searchNow: input.searchNow,
        },
        signal,
      });
    } catch (error) {
      const reply = refusal(error, addRefusal);
      if (reply) return reply;
      throw error;
    }
    const name = aniListName(added);
    const used = profiles.items.find(({ id }) => id === added.qualityProfileId);
    return jsonReply({
      added: true,
      titleId: added.id,
      type: added.mediaType,
      status: added.status,
      monitored: added.monitored,
      ...(used && { qualityProfile: used.name }),
      lang: added.languagePreference ?? preference,
      searching: input.searchNow,
      ...(name !== undefined && { name, nameFrom: 'anilist' as const }),
    });
  },
});
