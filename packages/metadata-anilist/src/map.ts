import {
  IsoDateSchema,
  LanguageCodeSchema,
  MetadataDetailsSchema,
  MetadataEpisodeSchema,
  MetadataPersonSchema,
  MetadataTitleSchema,
} from '@arrhub/contracts';
import type {
  IsoDate,
  LanguageCode,
  MetadataCharacter,
  MetadataDetails,
  MetadataEpisode,
  MetadataPerson,
  MetadataPersonCredit,
  MetadataTitle,
  VoiceLanguage,
} from '@arrhub/contracts';
import type {
  AniListMedia,
  AniListSchedule,
  AniListStaff,
  AniListSummary,
  AniListView,
} from './schemas.js';

/** AniList's image addresses, which the server's image route also knows. */
const imagePattern =
  /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\/(?:media\/anime\/(?:cover\/(?:extraLarge|large|medium|small)|banner)|(?:character|staff)\/(?:large|medium))\/[\w-]+\.(?:jpe?g|png|webp)$/i;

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

// The detail and person views.

/** How many titles a person is best known for. */
const knownForShown = 8;

const roles: Record<string, MetadataCharacter['role']> = {
  MAIN: 'main',
  SUPPORTING: 'supporting',
  BACKGROUND: 'background',
};

type VoiceActor = NonNullable<NonNullable<AniListView['characters']>['edges'][number]>['japanese'];

const voicedBy = (actors: VoiceActor, language: VoiceLanguage) =>
  (actors ?? []).flatMap((actor) => {
    const name = nonEmpty(actor?.name?.full) ?? nonEmpty(actor?.name?.native);
    if (!actor || !name) return [];
    return [
      defined({
        personId: String(actor.id),
        name,
        language,
        photoUrl: imageUrl(actor.image?.large),
      }),
    ];
  });

/** An anime with its genres, characters and their voices, and what AniList's users recommend. */
export const viewDetails = (media: AniListView): MetadataDetails => {
  const characters = (media.characters?.edges ?? []).flatMap((edge): MetadataCharacter[] => {
    const name = nonEmpty(edge?.node?.name?.full);
    if (!edge || !name) return [];
    return [
      defined({
        name,
        role: edge.role ? roles[edge.role] : undefined,
        photoUrl: imageUrl(edge.node?.image?.large),
        // The first of each language: AniList lists a character's every voice, by relevance.
        voiceActors: [
          ...voicedBy(edge.japanese, 'japanese').slice(0, 1),
          ...voicedBy(edge.english, 'english').slice(0, 1),
        ],
      }),
    ];
  });
  const score = media.averageScore;
  return MetadataDetailsSchema.parse(
    defined({
      title: animeTitle(media),
      genres: [
        ...new Set((media.genres ?? []).flatMap((genre) => (genre?.trim() ? [genre.trim()] : []))),
      ],
      rating: score && score > 0 && score <= 100 ? score / 10 : undefined,
      cast: [],
      characters,
      recommendations: titlesOf(
        (media.recommendations?.nodes ?? []).map((node) => node?.mediaRecommendation ?? null),
      ),
    }),
  );
};

/** Plain text from a staff page, which has Markdown links and spoilers. */
const biographyOf = (value: string | null | undefined) =>
  plainText(
    value
      ?.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1'),
  );

/**
 * A voice actor or other staff member with their anime: those they are best known for first, as
 * AniList's users rate them, then the rest newest first. Each anime once.
 */
export const staffPerson = (staff: AniListStaff): MetadataPerson => {
  type Credited = AniListSummary & {
    type?: string | null | undefined;
    popularity?: number | null | undefined;
  };
  type Entry = { title: MetadataTitle; role?: string; popularity: number };
  const seen = new Map<string, Entry>();
  const entries: Entry[] = [];
  const keep = (node: Credited | null | undefined, role: string | undefined) => {
    if (!node || node.type !== 'ANIME' || node.isAdult || seen.has(String(node.id))) return;
    const [title] = titlesOf([node]);
    if (!title) return;
    const entry: Entry = { title, ...(role && { role }), popularity: node.popularity ?? 0 };
    seen.set(String(node.id), entry);
    entries.push(entry);
  };
  for (const edge of staff.characterMedia?.edges ?? []) {
    const character = (edge?.characters ?? [])
      .flatMap((item) => (item?.name?.full?.trim() ? [item.name.full.trim()] : []))
      .join(', ');
    keep(edge?.node, nonEmpty(character));
  }
  for (const edge of staff.staffMedia?.edges ?? []) keep(edge?.node, nonEmpty(edge?.staffRole));

  const known = new Set(
    entries
      .filter((entry) => entry.popularity > 0)
      .sort((left, right) => right.popularity - left.popularity)
      .slice(0, knownForShown),
  );
  const newestFirst = (left: Entry, right: Entry) =>
    (right.title.releaseDate ?? String(right.title.year ?? '')).localeCompare(
      left.title.releaseDate ?? String(left.title.year ?? ''),
    );
  const credits: MetadataPersonCredit[] = [
    ...[...known].map(({ title, role }) => defined({ title, role, knownFor: true })),
    ...entries
      .filter((entry) => !known.has(entry))
      .sort(newestFirst)
      .map(({ title, role }) => defined({ title, role, knownFor: false })),
  ];
  const occupation = staff.primaryOccupations?.find((name) => name?.trim());
  return MetadataPersonSchema.parse(
    defined({
      personId: String(staff.id),
      name: nonEmpty(staff.name?.full) ?? nonEmpty(staff.name?.native),
      biography: biographyOf(staff.description),
      photoUrl: imageUrl(staff.image?.large),
      birthday: dateOf(staff.dateOfBirth),
      department: occupation?.trim(),
      credits,
    }),
  );
};
