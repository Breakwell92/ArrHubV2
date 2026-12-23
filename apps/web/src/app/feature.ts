import type { Component, MaybeRefOrGetter } from 'vue';
import type { RouteAccess } from '@arrhub/contracts';
import type { RouteRecordRaw } from 'vue-router';

export interface NavEntry {
  label: string;
  /** For the phone's bottom bar, where about eight letters fit. */
  shortLabel?: string;
  icon: Component;
  /** The path of the screen. Paths below it also mark the entry as active. */
  to: string;
  /** Who sees it. Without this, only admins do. Its route says the same in `meta.access`. */
  access?: RouteAccess;
  /** Position in the navigation, from low to high. */
  order: number;
  /** Where it goes on a phone: the bottom bar has room for five, and the rest are under More. */
  phone: 'bar' | 'more';
  /** Puts it at the foot of the sidebar. */
  atFoot?: boolean;
  /** Runs once in the layout's setup. Returns a count, which is hidden while it is 0. */
  useBadge?: () => MaybeRefOrGetter<number>;
  /** Runs once in the layout's setup. Marks the entry as active on screens outside its path. */
  useActive?: () => MaybeRefOrGetter<boolean>;
}

export interface SettingsSection {
  /** The last part of the address, such as `appearance` for /settings/appearance. */
  path: string;
  label: string;
  icon: Component;
  /** Who sees it. Without this, only admins do. */
  access?: RouteAccess;
  order: number;
  /** Runs once in the setup of the list. Returns a count, which is hidden while it is 0. */
  useBadge?: () => MaybeRefOrGetter<number>;
  component: () => Promise<Component>;
}

export interface Feature {
  /** Screens inside the app layout, with absolute paths. */
  routes?: RouteRecordRaw[];
  /** Screens without the layout or the event stream, for someone who isn't signed in. */
  publicRoutes?: RouteRecordRaw[];
  nav?: NavEntry | NavEntry[];
  settings?: SettingsSection;
}

/** What a folder under src/features adds to the app. The default export of its feature.ts. */
export const defineFeature = (feature: Feature): Feature => feature;
