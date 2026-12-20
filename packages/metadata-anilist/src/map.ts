import {
  IsoDateSchema,
  LanguageCodeSchema,
  MetadataEpisodeSchema,
  MetadataTitleSchema,
} from '@arrhub/contracts';
import type { IsoDate, LanguageCode, MetadataEpisode, MetadataTitle } from '@arrhub/contracts';
import type { AniListMedia, AniListSchedule, AniListSummary } from './schemas.js';

/** AniList's image addresses, which the server's image route also knows. */
const imagePattern =
  /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/(?:cover\/(?:extraLarge|large|medium|small)|banner)\/[\w-]+\.(?:jpe?g|png|webp)$/i;

const imageUrl = (address: string | null | undefined) =>
  address && imagePattern.test(address) ? address : undefined;

/** Leaves out the fields that have no value. */
const defined = <T extends object>(fields: T): T =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

const nonEmpty = (value: string | null | undefined) => value?.trim() || undefined;

type FuzzyDate = AniListSummary['startDate'];

const yearOf = (date: FuzzyDate) =>
  date?.year && date.year >= 1800 && date.year <= 9999 ? date.year : undefined;

/** Only a date with a year, month and day. AniList often knows just the year or month. */
const dateOf = (date: FuzzyDate): IsoDate | undefined => {
  const year = yearOf(date);
  if (!year || !date?.month || !date.day) return undefined;
  const pad = (value: number) => String(value).padStart(2, '0');
  const result = IsoDateSchema.safeParse(`${String(year)}-${pad(date.month)}-${pad(date.day)}`);
  return result.success ? result.data : undefined;
};

// AniList gives the country of origin. This is the language made there.
const countryLanguages: Record<string, string> = { JP: 'ja', KR: 'ko', CN: 'zh', TW: 'zh' };

const languageOf = (country: string | null | undefined): LanguageCode | undefined => {
  const result = LanguageCodeSchema.safeParse(country ? countryLanguages[country] : undefined);
  return result.success ? result.data : undefined;
};

// The contract has no TV_SHORT, so it counts as TV. MUSIC has no match.
const formats: Record<string, MetadataTitle['format']> = {
  TV: 'tv',
  TV_SHORT: 'tv',
  MOVIE: 'movie',
  OVA: 'ova',
  ONA: 'ona',
  SPECIAL: 'special',
};

/** Plain text from AniList's description, which has some HTML and hides spoilers in ~! !~. */
const plainText = (value: string | null | undefined) =>
  nonEmpty(
    value
      ?.replace(/~![\s\S]*?!~/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/\n{3,}/g, '\n\n'),
  );

type Titles = AniListSummary['title'];

/** The English title when there is one, which suits the UI, else romaji, else native. */
const mainTitle = (titles: Titles) =>
  nonEmpty(titles?.english) ?? nonEmpty(titles?.romaji) ?? nonEmpty(titles?.native);

const minutes = (value: number | null | undefined) => (value && value > 0 ? value : undefined);

/** Throws when even the checked fields don't make a title, which only a very odd answer can do. */
export const animeTitle = (media: AniListSummary): MetadataTitle => {
  const title = mainTitle(media.title) ?? '';
  const originalTitle = nonEmpty(media.title?.native);
  const known = new Set([title, originalTitle]);
  const others = [media.title?.romaji, media.title?.english, ...(media.synonyms ?? [])];
  const alternativeTitles = [...new Set(others.map(nonEmpty))].filter(
    (name): name is string => name !== undefined && !known.has(name),
  );
  return MetadataTitleSchema.parse(
    defined({
      mediaType: 'anime',
      title,
      originalTitle: originalTitle === title ? undefined : originalTitle,
      year: yearOf(media.startDate),
      releaseDate: dateOf(media.startDate),
      runtimeMinutes: minutes(media.duration),
      originalLanguage: languageOf(media.countryOfOrigin),
      overview: plainText(media.description),
      externalIds: { anilist: String(media.id) },
      alternativeTitles,
      posterUrl: imageUrl(media.coverImage?.extraLarge ?? media.coverImage?.large),
      backdropUrl: imageUrl(media.bannerImage),
      format: media.format ? formats[media.format] : undefined,
      episodeCount: media.episodes ?? undefined,
    }),
  );
};

const relationTypes: Record<string, 'prequel' | 'sequel'> = {
  PREQUEL: 'prequel',
  SEQUEL: 'sequel',
};

/** With the main studios, and the anime prequels and sequels. Other relations have no place yet. */
export const detailedTitle = (media: AniListMedia): MetadataTitle => {
  const studios = (media.studios?.nodes ?? []).flatMap((node) =>
    node?.name.trim() ? [node.name.trim()] : [],
  );
  const relations = (media.relations?.edges ?? []).flatMap((edge) => {
    const relation = edge?.relationType ? relationTypes[edge.relationType] : undefined;
    const name = mainTitle(edge?.node?.title);
    if (!relation || !edge?.node || edge.node.type !== 'ANIME' || !name) return [];
    return [{ title: name, externalIds: { anilist: String(edge.node.id) }, relation }];
  });
  return MetadataTitleSchema.parse({ ...animeTitle(media), studios, relations });
};

/** The anime in a list that can be read, leaving out adult ones. */
export const titlesOf = (items: readonly (AniListSummary | null)[]): MetadataTitle[] =>
  items.flatMap((item) => {
    if (!item || item.isAdult) return [];
    try {
      return [animeTitle(item)];
    } catch {
      return [];
    }
  });

/**
 * Every episode, numbered from 1 in one season, as AniList counts them. Air dates come from the
 * airing schedule, in UTC, which AniList only has for some anime. The schedule includes episodes
 * still to air, so the next one is there with its date.
 */
export const episodesOf = (
  media: AniListSchedule,
  schedule: readonly { episode: number; airingAt: number }[],
): MetadataEpisode[] => {
  const airDates = new Map<number, IsoDate>();
  for (const { episode, airingAt } of schedule) {
    const date = IsoDateSchema.safeParse(new Date(airingAt * 1000).toISOString().slice(0, 10));
    if (episode >= 1 && date.success) airDates.set(episode, date.data);
  }
  const count = Math.max(media.episodes ?? 0, ...airDates.keys());
  return Array.from({ length: count }, (_, index) =>
    MetadataEpisodeSchema.parse(
      defined({
        seasonNumber: 1,
        episodeNumber: index + 1,
        absoluteNumber: index + 1,
        airDate: airDates.get(index + 1),
      }),
    ),
  );
};
