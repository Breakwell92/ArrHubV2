import type {
  CallOptions,
  Episode,
  ExternalIds,
  IsoDate,
  MetadataChildren,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
  Season,
  Title,
  TitleStatus,
} from '@arrhub/contracts';

export type NewSeries = Omit<Title, 'id' | 'createdAt' | 'updatedAt'>;
export type SeasonInput = Omit<Season, 'id' | 'titleId' | 'createdAt' | 'updatedAt'>;
export type EpisodeInput = Omit<Episode, 'id' | 'titleId' | 'seasonId' | 'createdAt' | 'updatedAt'>;

/** What the person chose when adding a series. */
export type SeriesChoices = Partial<
  Pick<Title, 'monitored' | 'qualityProfileId' | 'rootFolder' | 'languagePreference'>
>;

/** Out by `today`. Specials count only when monitored, as Sonarr does. */
const counts = (episode: Episode, today: IsoDate) =>
  episode.airDate !== undefined &&
  episode.airDate <= today &&
  (episode.seasonNumber > 0 || episode.monitored);

/**
 * Downloaded when every episode that is out has a file. Otherwise wanted when the series and a
 * missing episode are monitored, else missing. A series with nothing out yet is wanted while
 * monitored.
 */
export function seriesStatus(
  series: Pick<Title, 'monitored'>,
  episodes: readonly Episode[],
  withFiles: ReadonlySet<Episode['id']>,
  today: IsoDate,
): TitleStatus {
  const out = episodes.filter((episode) => counts(episode, today));
  const lacking = out.filter((episode) => !withFiles.has(episode.id));
  if (out.length > 0 && lacking.length === 0) return 'downloaded';
  const wanted = out.length === 0 || lacking.some((episode) => episode.monitored);
  return series.monitored && wanted ? 'wanted' : 'missing';
}

/** The ids to look a series up by at TMDB, best first. */
export const seriesRefs = (ids: ExternalIds): MetadataRef[] =>
  (['tmdb', 'tvdb', 'imdb'] as const).flatMap((source) => {
    const id = ids[source];
    return id === undefined ? [] : [{ mediaType: 'series', source, id } as const];
  });

/** The series as the provider describes it. Undefined when none of the ids is known there. */
export async function lookUpSeries(
  metadata: MetadataProvider,
  ids: ExternalIds,
  options?: CallOptions,
): Promise<MetadataTitle | undefined> {
  for (const ref of seriesRefs(ids)) {
    const found = await metadata.get(ref, options);
    if (found?.mediaType === 'series') return found;
  }
  return undefined;
}

/** The series' seasons and episodes from the provider, by the first id it knows. */
export async function fetchSeasons(
  metadata: MetadataProvider,
  ids: ExternalIds,
  options?: CallOptions,
): Promise<Extract<MetadataChildren, { kind: 'episodes' }> | undefined> {
  for (const ref of seriesRefs(ids)) {
    const children = await metadata.getChildren(ref, options);
    if (children?.kind === 'episodes') return children;
  }
  return undefined;
}

// What a library series keeps of the provider's description.
const details = [
  'title',
  'originalTitle',
  'year',
  'releaseDate',
  'runtimeMinutes',
  'originalLanguage',
  'overview',
  'externalIds',
  'alternativeTitles',
  'posterUrl',
  'backdropUrl',
] as const satisfies readonly (keyof MetadataTitle & keyof Title)[];

/** A new library series from what the provider says and what the person chose. */
export function newSeries(found: MetadataTitle, choices: SeriesChoices): NewSeries {
  const kept = Object.fromEntries(
    details.filter((key) => found[key] !== undefined).map((key) => [key, found[key]]),
  ) as Pick<MetadataTitle, (typeof details)[number]>;
  // Sorted without "The", "A" or "An", as Sonarr does.
  const sortTitle = found.title.replace(/^(?:the|an?) +(?=\S)/i, '');
  return {
    ...kept,
    ...(sortTitle !== found.title && { sortTitle }),
    mediaType: 'series',
    monitored: choices.monitored ?? true,
    waitForMatch: false,
    ...(choices.qualityProfileId !== undefined && { qualityProfileId: choices.qualityProfileId }),
    ...(choices.rootFolder !== undefined && { rootFolder: choices.rootFolder }),
    ...(choices.languagePreference !== undefined && {
      languagePreference: choices.languagePreference,
    }),
  };
}

/**
 * Seasons and episodes to store from the provider's list. A new season is monitored when the
 * series is, except specials, as Sonarr does. A new episode follows its season, using the stored
 * season's choice when there is one. Stored seasons and episodes keep their own choice.
 */
export function seasonsToStore(
  children: Extract<MetadataChildren, { kind: 'episodes' }>,
  seriesMonitored: boolean,
  storedSeasons: readonly Pick<Season, 'seasonNumber' | 'monitored'>[] = [],
): { seasons: SeasonInput[]; episodes: EpisodeInput[] } {
  const stored = new Map(storedSeasons.map((season) => [season.seasonNumber, season.monitored]));
  const described = new Map(children.seasons.map((season) => [season.seasonNumber, season]));
  const numbers = [
    ...new Set([...described.keys(), ...children.episodes.map((e) => e.seasonNumber)]),
  ].sort((a, b) => a - b);
  const monitoredSeason = (number: number) => stored.get(number) ?? (seriesMonitored && number > 0);

  const seasons = numbers.map((number): SeasonInput => ({
    ...described.get(number),
    seasonNumber: number,
    monitored: monitoredSeason(number),
    episodeCount: children.episodes.filter((episode) => episode.seasonNumber === number).length,
  }));
  const episodes = children.episodes.map((episode): EpisodeInput => ({
    ...episode,
    monitored: monitoredSeason(episode.seasonNumber),
  }));
  return { seasons, episodes };
}
