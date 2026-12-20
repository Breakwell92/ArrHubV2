import type {
  CallOptions,
  ExternalIds,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
  Title,
  TitleStatus,
} from '@arrhub/contracts';

export type NewFilm = Omit<Title, 'id' | 'createdAt' | 'updatedAt'>;

/** What the person chose when adding a film. The language preference is used from phase 2. */
export type FilmChoices = Partial<
  Pick<Title, 'monitored' | 'qualityProfileId' | 'rootFolder' | 'languagePreference'>
>;

/** A film is downloaded once it has a file. Without one, monitoring decides. */
export const filmStatus = (film: Pick<Title, 'monitored'>, fileCount: number): TitleStatus => {
  if (fileCount > 0) return 'downloaded';
  return film.monitored ? 'wanted' : 'missing';
};

/** The ids to look a film up by at TMDB, best first. */
export const filmRefs = (ids: ExternalIds): MetadataRef[] => [
  ...(ids.tmdb === undefined ? [] : [{ mediaType: 'film', source: 'tmdb', id: ids.tmdb } as const]),
  ...(ids.imdb === undefined ? [] : [{ mediaType: 'film', source: 'imdb', id: ids.imdb } as const]),
];

/** The film as the provider describes it. Undefined when none of the ids is known there. */
export async function lookUpFilm(
  metadata: MetadataProvider,
  ids: ExternalIds,
  options?: CallOptions,
): Promise<MetadataTitle | undefined> {
  for (const ref of filmRefs(ids)) {
    const found = await metadata.get(ref, options);
    if (found?.mediaType === 'film') return found;
  }
  return undefined;
}

// What a library film keeps of the provider's description.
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

/** A new library film from what the provider says and what the person chose. */
export function newFilm(found: MetadataTitle, choices: FilmChoices): NewFilm {
  const kept = Object.fromEntries(
    details.filter((key) => found[key] !== undefined).map((key) => [key, found[key]]),
  ) as Pick<MetadataTitle, (typeof details)[number]>;
  // Sorted without "The", "A" or "An", as Radarr does.
  const sortTitle = found.title.replace(/^(?:the|an?) +(?=\S)/i, '');
  return {
    ...kept,
    ...(sortTitle !== found.title && { sortTitle }),
    mediaType: 'film',
    monitored: choices.monitored ?? true,
    waitForMatch: false,
    ...(choices.qualityProfileId !== undefined && { qualityProfileId: choices.qualityProfileId }),
    ...(choices.rootFolder !== undefined && { rootFolder: choices.rootFolder }),
    ...(choices.languagePreference !== undefined && {
      languagePreference: choices.languagePreference,
    }),
  };
}
