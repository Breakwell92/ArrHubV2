// English subtitles from OpenSubtitles, saved beside the video (DEV-378).
export { chooseSubtitle } from './choose.js';
export type { ChosenSubtitle } from './choose.js';
export {
  imdbNumber,
  maxRetries,
  minIntervalMs,
  OpenSubtitlesClient,
  OpenSubtitlesError,
  openSubtitlesUrl,
  searchParameters,
} from './client.js';
export type {
  DownloadedSubtitle,
  OpenSubtitlesOptions,
  OpenSubtitlesProblem,
  SubtitleAttributes,
  SubtitleQuery,
  SubtitleResult,
} from './client.js';
export { describedQuery, SubtitleFinder } from './finder.js';
export type { FinderOptions, FindOutcome, SubtitleTarget } from './finder.js';
export { hashChunkBytes, hashOfChunks, openSubtitlesHash } from './hash.js';
export { needsEnglishSubtitles } from './need.js';
export type { SubtitleNeedInput } from './need.js';
export {
  dailyAttempts,
  failedRetryMs,
  maxAttempts,
  nextSearchAt,
  retryAfterFailure,
} from './schedule.js';
export {
  describeSidecar,
  findSidecars,
  hasEnglishSidecar,
  playableExtensions,
  saveSidecar,
  SidecarExistsError,
  sidecarName,
  subtitleExtensions,
} from './sidecars.js';
export type { Sidecar } from './sidecars.js';
export { decodeSubtitle, srtToVtt, toVtt } from './vtt.js';
