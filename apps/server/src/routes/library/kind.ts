import { problemTypes } from '@arrhub/contracts';
import type {
  AddTitleSchema,
  CallOptions,
  LibraryTitle,
  LibraryTitleDetail,
  SearchTarget,
  Title,
  TitleStatus,
} from '@arrhub/contracts';
import { isAbsolute, relative, resolve } from 'node:path';
import type { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { ProblemError } from '../../app/problem.js';
import { imagePath } from '../images/image-address.js';
import type { ImageSources } from '../images/image-address.js';

export type AddTitle = z.output<typeof AddTitleSchema>;

/**
 * What the library routes need from one media type. Each type has a folder here that exports a
 * function making one, listed in `index.ts`. Seasons and episodes are the series kind's to add.
 */
export interface LibraryKind {
  /** For the list, from what is stored. */
  status(title: Title): TitleStatus;
  detail(title: Title): LibraryTitleDetail;
  /** Looks the title up at its metadata provider and stores it. */
  add(body: AddTitle): Promise<LibraryTitleDetail>;
  /**
   * The title as the list shows it, for a kind that fills in details it doesn't store, as games
   * do with IGDB's. `detail` fills them in itself.
   */
  show?(title: Title): Title;
  /** Fetches what `show` and `detail` fill in, before they are called. Never throws. */
  warm?(titles: readonly Title[], options?: CallOptions): Promise<void>;
}

/** What the library gives each kind besides the context: how to start a title's search. */
export interface LibraryKindOptions {
  search: (target: SearchTarget) => void;
}

export type LibraryKindFactory = (
  context: FeatureContext,
  options: LibraryKindOptions,
) => LibraryKind;

/** A title as the API gives it: its status, and images served by this server. */
export const libraryTitle = (
  sources: ImageSources,
  title: Title,
  status: TitleStatus,
): LibraryTitle => {
  const { posterUrl, backdropUrl, ...rest } = title;
  const poster = imagePath(sources, posterUrl);
  const backdrop = imagePath(sources, backdropUrl);
  return {
    ...rest,
    status,
    ...(poster !== undefined && { posterUrl: poster }),
    ...(backdrop !== undefined && { backdropUrl: backdrop }),
  };
};

/** Answers 400 with the field that is wrong. */
/** Whether a path is the root or somewhere inside it. */
export const inside = (root: string, path: string): boolean => {
  const between = relative(resolve(root), resolve(path));
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

export const invalid = (path: string, message: string): never => {
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors: [{ path, message }],
  });
};
