// Puts the test titles straight into a new database, before the server first opens it. Adding
// them through the API would need TMDB, which the stack must never call.
import { LanguageCodeSchema } from '@arrhub/contracts';
import type { Title } from '@arrhub/contracts';
import { migrateDatabase, openDatabase } from '@arrhub/db';
import type { TestRelease } from './releases.js';

export interface SeededTitle {
  release: TestRelease;
  titleId: Title['id'];
  episodeId?: string;
}

export function seedDatabase(path: string, releases: readonly TestRelease[]): SeededTitle[] {
  const database = openDatabase(path);
  try {
    migrateDatabase(database);
    // The server adds the public indexers on its first start unless this is set. Searching them
    // would reach real sites.
    database.settings.set('indexers.defaultsAdded', true);
    return database.transaction(() =>
      releases.map((release): SeededTitle => {
        // Not monitored, so the server's own searches grab nothing before the test does.
        const title = database.titles.create({
          mediaType: release.mediaType,
          title: release.title,
          year: release.year,
          releaseDate: release.episode?.airDate ?? `${String(release.year)}-03-01`,
          runtimeMinutes: release.runtimeMinutes,
          originalLanguage: LanguageCodeSchema.parse(release.mediaType === 'anime' ? 'ja' : 'en'),
          externalIds: release.externalIds,
          alternativeTitles: [],
          monitored: false,
          waitForMatch: false,
        });
        const { episode } = release;
        if (!episode) return { release, titleId: title.id };
        database.seasons.upsert(title.id, [
          { seasonNumber: 1, name: 'Season 1', monitored: false, episodeCount: 1 },
        ]);
        const [stored] = database.episodes.upsert(title.id, [
          {
            seasonNumber: 1,
            episodeNumber: 1,
            ...(episode.absoluteNumber !== undefined && { absoluteNumber: episode.absoluteNumber }),
            title: episode.title,
            airDate: episode.airDate,
            monitored: false,
          },
        ]);
        if (!stored) throw new Error(`${release.title} has no episode`);
        return { release, titleId: title.id, episodeId: stored.id };
      }),
    );
  } finally {
    database.close();
  }
}
