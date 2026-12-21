// Puts the phase 2 anime straight into a new database, before the server first opens it, as phase
// 1 does: adding it through the API would look it up.
import { LanguageCodeSchema } from '@arrhub/contracts';
import { migrateDatabase, openDatabase } from '@arrhub/db';
import { anime, metadataCanary } from './releases.js';

export interface SeededAnime {
  titleId: string;
  /** The episode ids, by episode number. */
  episodeIds: Record<number, string>;
}

export function seedAnime(path: string): SeededAnime {
  const database = openDatabase(path);
  try {
    migrateDatabase(database);
    // The server adds the public indexers on its first start unless this is set. Searching them
    // would reach real sites.
    database.settings.set('indexers.defaultsAdded', true);
    return database.transaction(() => {
      // Not monitored, so the server's own searches grab nothing before the tests do. No
      // language preference of its own: it follows the anime default, which the tests set.
      const title = database.titles.create({
        mediaType: 'anime',
        title: anime.title,
        year: anime.year,
        releaseDate: anime.episodes[0].airDate,
        runtimeMinutes: anime.runtimeMinutes,
        overview: metadataCanary,
        originalLanguage: LanguageCodeSchema.parse('ja'),
        externalIds: anime.externalIds,
        alternativeTitles: [],
        monitored: false,
        waitForMatch: false,
      });
      database.seasons.upsert(title.id, [
        {
          seasonNumber: 1,
          name: 'Season 1',
          monitored: false,
          episodeCount: anime.episodes.length,
        },
      ]);
      const stored = database.episodes.upsert(
        title.id,
        anime.episodes.map(({ number, title: name, airDate }) => ({
          seasonNumber: 1,
          episodeNumber: number,
          absoluteNumber: number,
          title: name,
          airDate,
          monitored: false,
        })),
      );
      const episodeIds = Object.fromEntries(
        stored.map((episode) => [episode.episodeNumber, episode.id]),
      );
      if (Object.keys(episodeIds).length !== anime.episodes.length) {
        throw new Error(`${anime.title} has ${String(stored.length)} episodes`);
      }
      return { titleId: title.id, episodeIds };
    });
  } finally {
    database.close();
  }
}
