import { z } from 'zod';
import { NonEmptyStringSchema } from '../domain/index.js';

/**
 * Problem types a client may want to tell apart. Any other failure uses `about:blank`, which means
 * the HTTP status says it all.
 */
export const problemTypes = {
  validationFailed: 'urn:arrhub:problem:validation-failed',
  inviteInvalid: 'urn:arrhub:problem:invite-invalid',
  tooManyAttempts: 'urn:arrhub:problem:too-many-attempts',
  nameTaken: 'urn:arrhub:problem:name-taken',
  alreadyInLibrary: 'urn:arrhub:problem:already-in-library',
  vpnCheckFailed: 'urn:arrhub:problem:vpn-check-failed',
  alreadyResolved: 'urn:arrhub:problem:already-resolved',
  profileInUse: 'urn:arrhub:problem:profile-in-use',
} as const;

/** The body of every error, sent as `application/problem+json` (RFC 9457). */
export const ProblemSchema = z.strictObject({
  // A string, not an enum, so an older client still reads a newer server's errors.
  type: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  status: z.number().int().min(400).max(599),
  detail: z.string().min(1).optional(),
  // Which inputs were wrong, when type is validation-failed. `path` is like `body.baseUrl`.
  errors: z.array(z.strictObject({ path: z.string(), message: NonEmptyStringSchema })).optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;
