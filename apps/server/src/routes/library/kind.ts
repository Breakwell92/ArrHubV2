import { problemTypes } from '@arrhub/contracts';
import type {
  AddTitleSchema,
  LibraryTitle,
  LibraryTitleDetail,
  Title,
  TitleStatus,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { ProblemError } from '../../app/problem.js';
import { imagePath } from '../images/image-address.js';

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
}

export type LibraryKindFactory = (context: FeatureContext) => LibraryKind;

/** A title as the API gives it: its status, and images served by this server. */
export const libraryTitle = (
  database: Database,
  title: Title,
  status: TitleStatus,
): LibraryTitle => {
  const { posterUrl, backdropUrl, ...rest } = title;
  const poster = imagePath(database, posterUrl);
  const backdrop = imagePath(database, backdropUrl);
  return {
    ...rest,
    status,
    ...(poster !== undefined && { posterUrl: poster }),
    ...(backdrop !== undefined && { backdropUrl: backdrop }),
  };
};

/** Answers 400 with the field that is wrong. */
export const invalid = (path: string, message: string): never => {
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors: [{ path, message }],
  });
};
