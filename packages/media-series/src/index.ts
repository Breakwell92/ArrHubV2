// Series media module: the Sonarr part. Anime builds on the same pieces.
export { cleanSeriesTitle } from './clean-title.js';
export { selectEpisodeFiles } from './files.js';
export {
  fetchSeasons,
  lookUpSeries,
  newSeries,
  seasonsToStore,
  seriesRefs,
  seriesStatus,
} from './library.js';
export type { EpisodeInput, NewSeries, SeasonInput, SeriesChoices } from './library.js';
export { findReleaseEpisodes, matchSeriesRelease, matchSeriesTitle, seriesNames } from './match.js';
export type { EpisodeLookup } from './match.js';
export {
  buildSeasonFolder,
  buildSeriesFolder,
  buildSeriesPath,
  cleanTitle,
  defaultSeriesNaming,
  titleThe,
} from './naming.js';
export type { EpisodeFormat, MultiEpisodeStyle, SeriesNaming } from './naming.js';
export { buildSeriesQueries, searchNames } from './queries.js';
export type { SeriesQueryOptions } from './queries.js';
export { createSeriesModule } from './series-module.js';
export type { SeriesModuleOptions } from './series-module.js';
