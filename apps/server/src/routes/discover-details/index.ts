import { canDescribe, metadataRoutes, PluginError } from '@arrhub/contracts';
import type {
  CastMember,
  Character,
  DiscoverProvider,
  MetadataDescriber,
  MetadataDetails,
  MetadataPerson,
  Person,
  TitleDetails,
} from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { imagePath } from '../images/image-address.js';
import { resultMaker, unique } from '../metadata-result.js';

/*
 * The Discover detail and person views: a title with its cast, characters and titles like it,
 * and a person with their titles. Display only: TMDB's data here must never reach a model. No MCP
 * or chat tool calls these routes, and they refuse the server's own internal token, which is
 * what those tools call the API with.
 */

// As Discover keeps its rows. The providers also keep their answers in the response cache.
const keepMs = 6 * 60 * 60 * 1000;
/** Enough for a long browse, without holding every title ever opened. */
const maxKept = 300;

/** The media types each provider describes. */
const describes: Record<DiscoverProvider, readonly string[]> = {
  tmdb: ['film', 'series'],
  anilist: ['anime'],
};

interface Kept<T> {
  expires: number;
  value: Promise<T | undefined>;
}

/** Answers in memory for a while, one fetch for each however many ask at once. */
class Memo<T> {
  readonly #entries = new Map<string, Kept<T>>();

  get(key: string, fetch: () => Promise<T | undefined>): Promise<T | undefined> {
    const now = Date.now();
    const kept = this.#entries.get(key);
    if (kept && kept.expires > now) return kept.value;
    this.#entries.delete(key);
    if (this.#entries.size >= maxKept) {
      const [oldest] = this.#entries.keys();
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    const entry: Kept<T> = { expires: now + keepMs, value: fetch() };
    // A failure is asked again next time.
    entry.value.catch(() => {
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    });
    this.#entries.set(key, entry);
    return entry.value;
  }
}

/** A provider's failure as the API answers it. */
const failed = (error: unknown): never => {
  if (!(error instanceof PluginError)) throw error;
  if (error.kind === 'not_found') return fail(404, 'The provider has no such entry');
  if (error.kind === 'auth') return fail(503, error.message);
  return fail(502, 'The metadata provider did not answer');
};

export default defineFeature(({ route, registry, database, config, auth }) => {
  const details = new Memo<MetadataDetails>();
  const people = new Memo<MetadataPerson>();
  const image = (address: string | undefined) => imagePath({ database, config }, address);

  const forPeopleOnly = (request: Parameters<typeof auth.isInternal>[0]) => {
    if (auth.isInternal(request)) fail(403, 'This is for people only, never for a model');
  };

  const describerOf = (provider: DiscoverProvider): MetadataDescriber => {
    const found = registry.metadata.get(provider);
    if (!found && provider === 'tmdb') {
      return fail(503, 'There is no TMDB key, so films and series have no details');
    }
    return canDescribe(found) ? found : fail(503, `${provider} is not set up`);
  };

  route(metadataRoutes.details).handle(async ({ params }, request): Promise<TitleDetails> => {
    forPeopleOnly(request);
    const { provider, mediaType, id } = params;
    if (!describes[provider].includes(mediaType)) {
      return fail(404, `${provider} has no ${mediaType}`);
    }
    const describer = describerOf(provider);
    let found: MetadataDetails | undefined;
    try {
      found = await details.get(`${provider}/${mediaType}/${id}`, () =>
        describer.details({ mediaType, source: provider, id }),
      );
    } catch (error) {
      return failed(error);
    }
    if (!found) return fail(404, 'No such title');

    const toResult = resultMaker({ database, config });
    const { title } = found;
    const backdropUrl = image(title.backdropUrl);
    const cast = found.cast.map(({ photoUrl, ...member }): CastMember => {
      const photo = image(photoUrl);
      return { ...member, ...(photo && { photoUrl: photo }) };
    });
    const characters = found.characters.map(({ photoUrl, voiceActors, ...character }) => {
      const photo = image(photoUrl);
      return {
        ...character,
        ...(photo && { photoUrl: photo }),
        voiceActors: voiceActors.map(({ photoUrl: voicePhoto, ...voice }) => {
          const path = image(voicePhoto);
          return { ...voice, ...(path && { photoUrl: path }) };
        }),
      } satisfies Character;
    });
    const item = toResult(title);
    return {
      provider,
      item,
      ...(backdropUrl && { backdropUrl }),
      ...(title.runtimeMinutes !== undefined && { runtimeMinutes: title.runtimeMinutes }),
      ...(found.seasonCount !== undefined && { seasonCount: found.seasonCount }),
      ...(title.episodeCount !== undefined && { episodeCount: title.episodeCount }),
      genres: found.genres,
      ...(found.rating !== undefined && { rating: found.rating }),
      cast,
      characters,
      recommendations: unique(found.recommendations.map(toResult)).filter(
        (result) =>
          result.mediaType !== item.mediaType ||
          result.externalIds[provider] !== item.externalIds[provider],
      ),
    };
  });

  route(metadataRoutes.person).handle(async ({ params }, request): Promise<Person> => {
    forPeopleOnly(request);
    const { provider, id } = params;
    const describer = describerOf(provider);
    let found: MetadataPerson | undefined;
    try {
      found = await people.get(`${provider}/${id}`, () => describer.person(id));
    } catch (error) {
      return failed(error);
    }
    if (!found) return fail(404, 'No such person');

    const toResult = resultMaker({ database, config });
    const photoUrl = image(found.photoUrl);
    const seen = new Set<string>();
    const credits = found.credits.flatMap(({ title, role, knownFor }) => {
      // Only what the views can open: films and series from TMDB, anime from AniList.
      if (!describes[provider].includes(title.mediaType)) return [];
      const key = `${title.mediaType}:${title.externalIds[provider] ?? ''}`;
      if (title.externalIds[provider] === undefined || seen.has(key)) return [];
      seen.add(key);
      return [{ item: toResult(title), ...(role !== undefined && { role }), knownFor }];
    });
    return {
      provider,
      personId: found.personId,
      name: found.name,
      ...(found.biography !== undefined && { biography: found.biography }),
      ...(photoUrl && { photoUrl }),
      ...(found.birthday !== undefined && { birthday: found.birthday }),
      ...(found.department !== undefined && { department: found.department }),
      credits,
    };
  });
});
