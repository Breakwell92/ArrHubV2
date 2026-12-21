import type { CalendarEntry } from '@arrhub/contracts';
import { CircleCheckIcon, CircleDashedIcon, ClockIcon } from '@lucide/vue';
import type { Component } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { Day } from './dates';

export type EntryStatus = CalendarEntry['status'];

export const statusDetails: Record<
  EntryStatus,
  { label: string; description: string; icon: Component; badge: string; text: string }
> = {
  downloaded: {
    label: 'Downloaded',
    description: 'There is a file for it.',
    icon: CircleCheckIcon,
    badge: 'bg-primary/14 text-brand',
    text: 'text-brand',
  },
  missing: {
    label: 'Missing',
    description: 'It is out, and there is no file yet.',
    icon: CircleDashedIcon,
    badge: 'bg-warning/14 text-warning',
    text: 'text-warning',
  },
  upcoming: {
    label: 'Upcoming',
    description: 'It is not out yet.',
    icon: ClockIcon,
    badge: 'bg-secondary text-muted-foreground',
    text: 'text-muted-foreground',
  },
};

/** Such as S02E05. */
export const episodeCode = ({
  seasonNumber,
  episodeNumber,
}: NonNullable<CalendarEntry['episode']>): string =>
  `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;

/** What the entry is, under the title's name: an episode, or the film's release. */
export const entryDetail = ({ episode }: CalendarEntry): string => {
  if (!episode) return 'Release';
  return episode.title ? `${episodeCode(episode)} · ${episode.title}` : episodeCode(episode);
};

/** The whole entry in words, for a link's name. */
export const entryLabel = (entry: CalendarEntry): string =>
  `${entry.titleName}, ${entryDetail(entry)}, ${statusDetails[entry.status].label}`;

/**
 * The title's screen. It has no address for one episode yet, so an episode opens its title, where
 * the seasons list it.
 */
export const entryLink = (entry: CalendarEntry): RouteLocationRaw => ({
  name: 'title',
  params: { titleId: entry.titleId },
});

export const entryKey = (entry: CalendarEntry): string =>
  `${entry.titleId}:${entry.episode?.id ?? 'release'}`;

const byTitleThenEpisode = (left: CalendarEntry, right: CalendarEntry) =>
  left.titleName.localeCompare(right.titleName) ||
  (left.episode?.seasonNumber ?? 0) - (right.episode?.seasonNumber ?? 0) ||
  (left.episode?.episodeNumber ?? 0) - (right.episode?.episodeNumber ?? 0);

/** Entries by their day, each day in title order. */
export const groupByDay = (entries: readonly CalendarEntry[]): Map<Day, CalendarEntry[]> => {
  const days = new Map<Day, CalendarEntry[]>();
  for (const entry of entries) {
    const list = days.get(entry.date) ?? [];
    list.push(entry);
    days.set(entry.date, list);
  }
  for (const list of days.values()) list.sort(byTitleThenEpisode);
  return days;
};
