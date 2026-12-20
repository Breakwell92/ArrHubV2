import { calendarRoutes } from '@arrhub/contracts';
import type { CalendarEntry, MediaFile, Title } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { invalid } from '../library/kind.js';
import { localDate } from '../library/series/today.js';

/**
 * Episodes that air, and films that come out, between two dates across the library. Each is
 * downloaded, missing when it is out without a file, or upcoming.
 */
export default defineFeature(({ route, database }) => {
  route(calendarRoutes.list).handle(({ query }) => {
    const { from, to, mediaType, sort, page, pageSize } = query;
    if (to < from) invalid('query.to', 'must not be before from');
    const today = localDate();
    const titles = new Map<Title['id'], Title | undefined>();
    const titleOf = (id: Title['id']) => {
      if (!titles.has(id)) titles.set(id, database.titles.get(id));
      return titles.get(id);
    };
    const filed = new Map<Title['id'], MediaFile[]>();
    const filesOf = (id: Title['id']) => {
      const files = filed.get(id) ?? database.files.listByTitle(id);
      filed.set(id, files);
      return files;
    };
    const statusOf = (date: string, downloaded: boolean): CalendarEntry['status'] =>
      downloaded ? 'downloaded' : date > today ? 'upcoming' : 'missing';
    const wanted = (title: Title) => mediaType === undefined || mediaType.includes(title.mediaType);

    const episodes = database.episodes
      .listByAirDate(from, to)
      .flatMap((episode): CalendarEntry[] => {
        const title = titleOf(episode.titleId);
        if (!title || !wanted(title) || episode.airDate === undefined) return [];
        return [
          {
            titleId: title.id,
            titleName: title.title,
            mediaType: title.mediaType,
            date: episode.airDate,
            episode: {
              id: episode.id,
              seasonNumber: episode.seasonNumber,
              episodeNumber: episode.episodeNumber,
              ...(episode.title !== undefined && { title: episode.title }),
            },
            status: statusOf(
              episode.airDate,
              filesOf(title.id).some((file) => file.episodeIds.includes(episode.id)),
            ),
          },
        ];
      });
    // A film's file holds no episodes, so any file means it is downloaded.
    const films = database.titles.list({ mediaType: 'film' }).flatMap((title): CalendarEntry[] => {
      const date = title.releaseDate;
      if (date === undefined || date < from || date > to || !wanted(title)) return [];
      return [
        {
          titleId: title.id,
          titleName: title.title,
          mediaType: title.mediaType,
          date,
          status: statusOf(date, filesOf(title.id).length > 0),
        },
      ];
    });

    const direction = sort === '-date' ? -1 : 1;
    const order = (entry: CalendarEntry) =>
      [
        entry.titleName.toLowerCase(),
        entry.episode?.seasonNumber ?? 0,
        entry.episode?.episodeNumber ?? 0,
      ] as const;
    const items = [...episodes, ...films].toSorted((left, right) => {
      if (left.date !== right.date) return (left.date < right.date ? -1 : 1) * direction;
      const [a, b] = [order(left), order(right)];
      for (const index of [0, 1, 2] as const) {
        if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
      }
      return 0;
    });
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length };
  });
});
