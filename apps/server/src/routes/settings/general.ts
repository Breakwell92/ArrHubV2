import { isAbsolute, relative, resolve } from 'node:path';
import { mergePatch, problemTypes, SettingsSchema } from '@arrhub/contracts';
import type {
  MediaType,
  QualityProfileId,
  Settings,
  UpdateSettingsSchema,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { z } from 'zod';
import { ProblemError } from '../../app/problem.js';
import type { Config } from '../../config/config.js';

/** Where the general settings are kept. The importer reads the same key. */
export const generalSettingsKey = 'general';

export type SettingsUpdate = z.infer<typeof UpdateSettingsSchema>;

/** What the settings are before anything is saved. */
export const defaultSettings = (): Settings => ({
  mediaFolders: [],
  pathMappings: [],
  defaultQualityProfiles: {},
  addresses: {},
});

// Other features may have saved a part, so what is missing gets its default and what is unknown
// is dropped.
const StoredSettingsSchema = z.object(SettingsSchema.shape);

export const readSettings = (database: Database): Settings =>
  StoredSettingsSchema.parse({
    ...defaultSettings(),
    ...database.settings.get(generalSettingsKey, z.record(z.string(), z.unknown())),
  });

const configuredRoots = new WeakMap<Config, readonly string[]>();

/**
 * The config the features see. Its media roots are the configured ones, or, when none are
 * configured, the saved media folders, read on every use so a saved folder counts at once. With
 * configured roots, a saved folder must be inside one of them.
 */
export const withSavedMediaFolders = (config: Config, database: Database): Config => {
  const live: Config = {
    ...config,
    get mediaRoots() {
      if (config.mediaRoots.length > 0) return config.mediaRoots;
      const saved = readSettings(database).mediaFolders.map(({ path }) => path);
      return [...new Set(saved.filter((path) => isAbsolute(path)))];
    },
  };
  configuredRoots.set(live, config.mediaRoots);
  return live;
};

/** The media roots from the config file or environment, without the saved folders. */
export const configuredMediaRoots = (config: Config): readonly string[] =>
  configuredRoots.get(config) ?? config.mediaRoots;

/** Whether a path is the root or somewhere inside it. */
const inside = (root: string, path: string): boolean => {
  const between = relative(resolve(root), resolve(path));
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

type FieldError = { path: string; message: string };

const refuse = (errors: FieldError[]): never => {
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    detail: errors
      .map(({ path, message }) => `${path.replace(/^body\./, '')}: ${message}`)
      .join('; '),
    errors,
  });
};

/** Applies a PATCH body to the saved settings, answering 400 when the result isn't valid. */
export const applySettingsUpdate = (
  current: Settings,
  body: SettingsUpdate,
  {
    roots,
    profileType,
  }: {
    roots: readonly string[];
    /** A profile's media type, null when it has none, or undefined when there is no such profile. */
    profileType: (id: QualityProfileId) => MediaType | null | undefined;
  },
): Settings => {
  const result = SettingsSchema.safeParse(mergePatch(current, body));
  if (!result.success) {
    return refuse(
      result.error.issues.map(({ path, message }) => ({
        path: ['body', ...path].join('.'),
        message,
      })),
    );
  }
  const next = result.data;
  const errors: FieldError[] = [];
  next.mediaFolders.forEach(({ path }, index) => {
    const at = `body.mediaFolders.${String(index)}.path`;
    if (!isAbsolute(path)) errors.push({ path: at, message: 'must be a whole path on the server' });
    else if (roots.length > 0 && !roots.some((root) => inside(root, path))) {
      errors.push({
        path: at,
        message: `must be inside one of the media roots: ${roots.join(', ')}`,
      });
    }
  });
  next.pathMappings.forEach(({ serverPath }, index) => {
    if (!isAbsolute(serverPath)) {
      errors.push({
        path: `body.pathMappings.${String(index)}.serverPath`,
        message: 'must be a whole path on the server',
      });
    }
  });
  for (const [mediaType, id] of Object.entries(next.defaultQualityProfiles)) {
    const type = profileType(id);
    if (type === undefined) {
      errors.push({
        path: `body.defaultQualityProfiles.${mediaType}`,
        message: 'no such quality profile',
      });
    } else if (type !== null && type !== mediaType) {
      errors.push({
        path: `body.defaultQualityProfiles.${mediaType}`,
        message: `that quality profile is for ${type}`,
      });
    }
  }
  if (errors.length > 0) refuse(errors);
  return next;
};
