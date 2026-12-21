// Music media module: the Lidarr part, with a tag writer for FLAC and MP3.
export { discCount, placeOf } from './album.js';
export type { AlbumFacts, MusicAlbumSource, TrackPlace } from './album.js';
export { cleanName, sameName } from './clean.js';
export { AUDIO_EXTENSIONS, selectMusicFiles } from './files.js';
export { albumAirDate, albumStatus, mainEdition, newAlbum, planTracks, tagsOf } from './library.js';
export type { AlbumChoices, NewAlbum, PlannedTrack, TagSource } from './library.js';
export { matchMusicRelease } from './match.js';
export { createMusicModule } from './music-module.js';
export type { MusicModuleOptions } from './music-module.js';
export { buildMusicPath, safeName } from './naming.js';
export { buildMusicQueries } from './queries.js';
export { readFlacComments, tagFlac } from './tags/flac.js';
export { readId3, tagMp3 } from './tags/id3.js';
export type { TrackTags } from './tags/tags.js';
export { canTag, writeTrackTags } from './tags/write.js';
export type { TagResult } from './tags/write.js';
