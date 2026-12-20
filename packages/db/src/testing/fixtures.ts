// Made-up rows for this package's tests. Not part of the build.
import { randomUUID } from 'node:crypto';
import {
  IndexerIdSchema,
  InfoHashSchema,
  LanguageCodeSchema,
  LanguageVerdictSchema,
  TitleIdSchema,
} from '@arrhub/contracts';
import type { Database, NewTitle, SeenRelease } from '../index.js';

/** A copy of an object without some of its fields. */
export function without<T extends object, K extends keyof T>(object: T, ...keys: K[]): Omit<T, K> {
  const kept = Object.entries(object).filter(([key]) => !keys.some((dropped) => dropped === key));
  return Object.fromEntries(kept) as Omit<T, K>;
}

export const english = LanguageCodeSchema.parse('en');
export const indexerId = IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01');
export const otherIndexerId = IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a02');
export const missingTitleId = TitleIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a03');
export const infoHash = InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10');
export const otherInfoHash = InfoHashSchema.parse('dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c');

export const verdict = LanguageVerdictSchema.parse({
  audioLanguages: ['en', 'ja'],
  subtitleLanguages: ['en'],
  confidence: 0.9,
  decidingStage: 'release_name',
  reasons: ['The name says Dual-Audio'],
  signals: [],
  checkedAt: '2026-01-02T03:04:05.000Z',
});

export const film: NewTitle = {
  mediaType: 'film',
  title: 'The Matrix',
  externalIds: { tmdb: '603', imdb: 'tt0133093' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
};

export const series: NewTitle = {
  mediaType: 'series',
  title: 'Breaking Bad',
  externalIds: { tvdb: '81189' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
};

export const sighting: SeenRelease = {
  parsed: {
    rawTitle: 'The.Matrix.1999.1080p.BluRay.x264-GRP',
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    audioLanguages: [english],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
  },
  releaseName: 'The.Matrix.1999.1080p.BluRay.x264-GRP',
  indexerId,
  downloadUrl: 'https://indexer.example/download/1.torrent',
  guid: 'https://indexer.example/details/1',
  infoHash,
  sizeBytes: 12_345_678_901,
  seeders: 10,
  categories: [2000],
  attributes: { language: ['English'] },
};

export const episode = (episodeNumber: number, seasonNumber = 1) => ({
  seasonNumber,
  episodeNumber,
  monitored: true,
});

/** A film that was searched, picked, grabbed, downloaded and imported. */
export function addGrabbedFilm(database: Database) {
  const title = database.titles.create(film);
  const release = database.releases.record({ ...sighting, titleId: title.id });
  const ids = { titleId: title.id, releaseId: release.id };
  const shortlist = database.shortlists.create({
    titleId: title.id,
    entries: [{ releaseId: release.id, score: 1, reasons: [], meetsRequirements: true }],
    rejected: [],
  });
  const pick = database.picks.create({
    ...ids,
    shortlistId: shortlist.id,
    reason: 'Smallest file',
    pickedBy: 'user',
  });
  const grab = database.grabs.create({
    ...ids,
    releasePickId: pick.id,
    torrentUrl: release.downloadUrl,
    infoHash,
    status: 'sent',
  });
  const download = database.downloads.create({
    ...ids,
    grabId: grab.id,
    infoHash,
    torrentName: release.releaseName,
    sizeBytes: release.sizeBytes,
    downloadedBytes: 0,
    progress: 0,
    status: 'downloading',
  });
  const file = database.files.create({
    ...ids,
    episodeIds: [],
    path: `/films/${randomUUID()}.mkv`,
    sizeBytes: release.sizeBytes,
  });
  const event = database.history.add({
    ...ids,
    grabId: grab.id,
    type: 'grabbed',
    message: 'Grabbed',
  });
  const attention = database.attention.create({
    ...ids,
    shortlistId: shortlist.id,
    kind: 'failed_check',
    message: 'No English audio',
    offers: [],
  });
  return { title, release, shortlist, pick, grab, download, file, event, attention };
}
