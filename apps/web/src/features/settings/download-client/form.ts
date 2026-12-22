import type { DownloadClientConfig } from '@arrhub/contracts';
import type { api } from '@/api';
import type { BodyOf } from '../_shared/body';
import { isWebAddress } from '../_shared/problem';
import { settingsMediaTypes, type SettingsMediaType } from '../_shared/media-types';

export type DownloadClientChanges = BodyOf<typeof api.downloadClient.update>;

/** The server refuses any other category, so Radarr's and Sonarr's are never touched. */
export const categoryPrefix = 'arrhub-';

export interface DownloadClientForm {
  baseUrl: string;
  username: string;
  /** `undefined` keeps the saved password, a string replaces it and `null` removes it. */
  password: string | null | undefined;
  vpnInterface: string;
  /** qBittorrent runs in a container, so the VPN check trusts its own list of interfaces. */
  inContainer: boolean;
  categories: Record<SettingsMediaType, string>;
}

export const toForm = (config: DownloadClientConfig): DownloadClientForm => ({
  baseUrl: config.baseUrl ?? '',
  username: config.username ?? '',
  password: undefined,
  vpnInterface: config.vpnInterface ?? '',
  inContainer: config.inContainer ?? false,
  categories: {
    film: config.categories.film ?? '',
    series: config.categories.series ?? '',
    anime: config.categories.anime ?? '',
  },
});

/** Why a category can't be used, or undefined when it can. */
export const categoryProblem = (category: string): string | undefined => {
  const trimmed = category.trim();
  if (trimmed === '') return 'Give it a category.';
  if (!trimmed.startsWith(categoryPrefix)) {
    return `Start it with ${categoryPrefix}, so the categories of Radarr and Sonarr are never touched.`;
  }
  if (trimmed === categoryPrefix) return `Add a name after ${categoryPrefix}.`;
  if (/\s/.test(trimmed)) return 'Leave out spaces.';
  return undefined;
};

/** What is wrong with the form, by field. Empty when it can be saved. */
export const formProblems = (form: DownloadClientForm): Record<string, string> => {
  const problems: Record<string, string> = {};
  if (!isWebAddress(form.baseUrl.trim())) {
    problems['baseUrl'] =
      'Give the address of the qBittorrent web UI, such as http://192.168.1.10:8080.';
  }
  for (const mediaType of settingsMediaTypes) {
    const problem = categoryProblem(form.categories[mediaType]);
    if (problem) problems[`categories.${mediaType}`] = problem;
  }
  return problems;
};

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** The PATCH body for what changed. A password left empty is kept. */
export const toChanges = (
  form: DownloadClientForm,
  saved: DownloadClientConfig,
): DownloadClientChanges => {
  const changes: DownloadClientChanges = {};
  if (form.baseUrl.trim() !== (saved.baseUrl ?? '')) changes.baseUrl = form.baseUrl.trim();
  if (form.username.trim() !== (saved.username ?? '')) changes.username = orNull(form.username);
  if (form.password === null) changes.password = null;
  else if (form.password) changes.password = form.password;
  if (form.vpnInterface.trim() !== (saved.vpnInterface ?? '')) {
    changes.vpnInterface = orNull(form.vpnInterface);
  }
  if (form.inContainer !== (saved.inContainer ?? false)) changes.inContainer = form.inContainer;
  const categories: NonNullable<DownloadClientChanges['categories']> = {};
  for (const mediaType of settingsMediaTypes) {
    const category = form.categories[mediaType].trim();
    if (category !== (saved.categories[mediaType] ?? '')) categories[mediaType] = category;
  }
  if (Object.keys(categories).length > 0) changes.categories = categories;
  return changes;
};
