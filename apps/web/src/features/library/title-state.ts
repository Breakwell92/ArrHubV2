import type { LibraryTitle } from '@arrhub/contracts';
import {
  CircleArrowDownIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  EyeOffIcon,
} from '@lucide/vue';
import type { Component } from 'vue';

/**
 * How a title stands, as v1 showed it under each poster: its status, except that one in the queue
 * is downloading, and one that isn't monitored says so.
 */
export type TitleState = 'downloading' | 'downloaded' | 'wanted' | 'unmonitored' | 'missing';

export const titleStateOf = ({
  status,
  monitored,
  downloading,
}: Pick<LibraryTitle, 'status' | 'monitored' | 'downloading'>): TitleState => {
  if (downloading) return 'downloading';
  if (status === 'missing') return monitored ? 'missing' : 'unmonitored';
  return status;
};

export const titleStates: Record<TitleState, { label: string; icon: Component; class: string }> = {
  downloading: {
    label: 'Downloading',
    icon: CircleArrowDownIcon,
    class: 'text-sky-700 dark:text-sky-400',
  },
  // Filled, with the tick cut out of it.
  downloaded: { label: 'Downloaded', icon: CircleCheckIcon, class: 'fill-brand text-background' },
  wanted: { label: 'Wanted', icon: ClockIcon, class: 'text-warning' },
  unmonitored: { label: 'Unmonitored', icon: EyeOffIcon, class: 'text-faint-foreground' },
  missing: { label: 'Missing', icon: CircleDashedIcon, class: 'text-faint-foreground' },
};
