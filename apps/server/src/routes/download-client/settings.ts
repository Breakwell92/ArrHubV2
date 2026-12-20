import { DownloadClientSettingsSchema, mergePatch, problemTypes } from '@arrhub/contracts';
import type {
  DownloadClientConfig,
  DownloadClientSettings,
  MediaType,
  UpdateDownloadClientSchema,
} from '@arrhub/contracts';
import type { DownloadClientInput } from '@arrhub/db';
import type { z } from 'zod';
import { ProblemError } from '../../app/problem.js';

/** Every category ArrHub uses starts with this, so Radarr's and Sonarr's are never touched. */
export const categoryPrefix = 'arrhub-';

export const defaultCategories: Partial<Record<MediaType, string>> = {
  film: 'arrhub-films',
  series: 'arrhub-series',
  anime: 'arrhub-anime',
};

export const isOurCategory = (category: string): boolean =>
  category.startsWith(categoryPrefix) && category.length > categoryPrefix.length;

export type DownloadClientUpdate = z.infer<typeof UpdateDownloadClientSchema>;

/** What the web UI sees before anything is saved. */
export const unsetConfig = (): DownloadClientConfig => ({
  hasPassword: false,
  categories: { ...defaultCategories },
});

const sameOrigin = (left: string | undefined, right: string) =>
  left !== undefined && new URL(left).origin === new URL(right).origin;

/**
 * Applies a PATCH body to what is stored, answering 400 when the result isn't valid. A missing
 * category goes back to its default. The stored password is only kept for the same address, so a
 * changed address can't be used to send it somewhere else.
 */
export const applyUpdate = (
  stored: DownloadClientSettings | undefined,
  { password, ...body }: DownloadClientUpdate,
): DownloadClientInput => {
  // A null in a patch removes the field.
  const merged = mergePatch(stored ?? unsetConfig(), {
    ...body,
    hasPassword: null,
  }) as Partial<DownloadClientInput>;
  merged.categories = { ...defaultCategories, ...merged.categories };

  const errors: { path: string; message: string }[] = [];
  const result = DownloadClientSettingsSchema.omit({ hasPassword: true }).safeParse(merged);
  for (const { path, message } of result.error?.issues ?? []) {
    errors.push({
      path: ['body', ...path].join('.'),
      message:
        path[0] === 'baseUrl' && merged.baseUrl === undefined ? 'set the address first' : message,
    });
  }
  if (result.success) {
    const url = new URL(result.data.baseUrl);
    if (url.username || url.password) {
      errors.push({
        path: 'body.baseUrl',
        message: 'put the username and password in their own fields',
      });
    }
    for (const [mediaType, category] of Object.entries(result.data.categories)) {
      if (!isOurCategory(category)) {
        errors.push({
          path: `body.categories.${mediaType}`,
          message: `must start with ${categoryPrefix}, so the categories of Radarr and Sonarr are never touched`,
        });
      }
    }
  }
  if (!result.success || errors.length > 0) {
    throw new ProblemError({
      type: problemTypes.validationFailed,
      title: 'The request is not valid',
      status: 400,
      errors,
    });
  }
  const next = result.data;
  if (password !== undefined) return { ...next, password };
  return sameOrigin(stored?.baseUrl, next.baseUrl) ? next : { ...next, password: null };
};
