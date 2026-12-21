import { randomUUID } from 'node:crypto';
import { mergePatch, problemTypes, QualityProfileSchema, qualityRoutes } from '@arrhub/contracts';
import type { QualityProfile } from '@arrhub/contracts';
import { isQuality, qualities } from '@arrhub/search';
import { defineFeature } from '../../app/feature.js';
import { fail, ProblemError } from '../../app/problem.js';
import { addDefaultProfiles } from './defaults.js';

/** Sorts by a field, with a leading `-` for descending, and cuts out one page. */
const pageOf = <T>(
  items: readonly T[],
  { page, pageSize, sort }: { page: number; pageSize: number; sort: string },
  valueOf: (item: T) => string | number,
) => {
  const direction = sort.startsWith('-') ? -1 : 1;
  const sorted = [...items].sort((left, right) => {
    const a = valueOf(left);
    const b = valueOf(right);
    return a === b ? 0 : (a < b ? -1 : 1) * direction;
  });
  return { items: sorted.slice((page - 1) * pageSize, page * pageSize), total: items.length };
};

/** Checks a whole profile before it is saved, answering 400 with what is wrong. */
const checked = (value: { allowedQualities?: readonly string[] }): QualityProfile => {
  const result = QualityProfileSchema.safeParse(value);
  const errors = (value.allowedQualities ?? []).flatMap((quality, index) =>
    isQuality(quality)
      ? []
      : [{ path: `body.allowedQualities.${String(index)}`, message: 'unknown quality' }],
  );
  if (result.success && errors.length === 0) return result.data;
  for (const { path, message } of result.error?.issues ?? []) {
    errors.push({ path: ['body', ...path].join('.'), message });
  }
  throw new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors,
  });
};

// Deleting a profile can only break a foreign key. SQLite names a RESTRICT one a trigger, and
// Drizzle wraps the driver's error.
const isConstraintError = (error: unknown): boolean =>
  error instanceof Error &&
  (('code' in error && String(error.code).startsWith('SQLITE_CONSTRAINT')) ||
    isConstraintError(error.cause));

export default defineFeature(({ route, database }) => {
  addDefaultProfiles(database);

  route(qualityRoutes.listQualities).handle(({ query }) =>
    pageOf(qualities, query, (quality) => quality.order),
  );

  route(qualityRoutes.listProfiles).handle(({ query }) =>
    pageOf(database.qualityProfiles.list(), query, (profile) => profile.name.toLowerCase()),
  );

  route(qualityRoutes.createProfile).handle(({ body }) => {
    // The id and dates are only there to check the rest. The repository sets its own.
    const now = new Date().toISOString();
    const whole = { ...body, id: randomUUID(), createdAt: now, updatedAt: now };
    checked(whole);
    return database.qualityProfiles.create(body);
  });

  route(qualityRoutes.updateProfile).handle(({ params, body }) => {
    const current =
      database.qualityProfiles.get(params.qualityProfileId) ?? fail(404, 'No such quality profile');
    const next = checked(mergePatch(current, body) as QualityProfile);
    return (
      database.qualityProfiles.update(current.id, {
        name: next.name,
        mediaType: next.mediaType ?? null,
        allowedQualities: next.allowedQualities,
        preferredQualities: next.preferredQualities ?? null,
        sizeLimits: next.sizeLimits,
        upgradeUntilQuality: next.upgradeUntilQuality ?? null,
        allowUpgrades: next.allowUpgrades,
      }) ?? fail(404, 'No such quality profile')
    );
  });

  route(qualityRoutes.removeProfile).handle(({ params }) => {
    try {
      if (!database.qualityProfiles.delete(params.qualityProfileId)) {
        fail(404, 'No such quality profile');
      }
    } catch (error) {
      if (!isConstraintError(error)) throw error;
      fail(409, 'Titles still use this profile', problemTypes.profileInUse);
    }
  });
});
