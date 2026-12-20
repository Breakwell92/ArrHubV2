import { historyRoutes } from '@arrhub/contracts';
import type { TitleId } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';

// Read in full and filtered here, because the history repository pages only by title.
const allEvents = 1_000_000;

/** What happened: grabs, downloads, imports and blocklisting. */
export default defineFeature(({ route, database }) => {
  route(historyRoutes.list).handle(({ query }) => {
    const names = new Map<TitleId, string>();
    const nameOf = (titleId: TitleId) => {
      const name = names.get(titleId) ?? database.titles.get(titleId)?.title ?? 'Unknown title';
      names.set(titleId, name);
      return name;
    };
    const events = database.history
      .list({ limit: allEvents, ...(query.titleId && { titleId: query.titleId }) })
      .filter((event) => query.type === undefined || query.type.includes(event.type));
    // Stored newest first.
    if (query.sort === 'createdAt') events.reverse();
    const start = (query.page - 1) * query.pageSize;
    return {
      items: events
        .slice(start, start + query.pageSize)
        .map((event) => ({ ...event, titleName: nameOf(event.titleId) })),
      total: events.length,
    };
  });
});
