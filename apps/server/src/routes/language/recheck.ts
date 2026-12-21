import { IsoDateTimeSchema, TitleIdSchema } from '@arrhub/contracts';
import type { TitleId } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { z } from 'zod';

const key = 'languageRechecks';

const RecheckRequestSchema = z.strictObject({
  titleId: TitleIdSchema,
  requestedAt: IsoDateTimeSchema,
});
export type RecheckRequest = z.infer<typeof RecheckRequestSchema>;

const RequestsSchema = z.array(RecheckRequestSchema);

/**
 * Titles whose files should be checked again against their language preference. Kept in the
 * settings so they survive a restart. The post-download check of the language engine takes them
 * from here, and reports each file as a `language_check` event.
 */
export const recheckRequests = (database: Database): RecheckRequest[] =>
  database.settings.get(key, RequestsSchema) ?? [];

/** Asks for a re-check. Asking again for the same title moves it to the end. */
export const requestRecheck = (database: Database, titleId: TitleId, now = new Date()): void => {
  const others = recheckRequests(database).filter((request) => request.titleId !== titleId);
  const requestedAt = IsoDateTimeSchema.parse(now.toISOString());
  database.settings.set(key, [...others, { titleId, requestedAt }]);
};

/** Removes a title's request, once it is checked or the title is gone. */
export const finishRecheck = (database: Database, titleId: TitleId): void => {
  const requests = recheckRequests(database);
  const left = requests.filter((request) => request.titleId !== titleId);
  if (left.length !== requests.length) database.settings.set(key, left);
};
