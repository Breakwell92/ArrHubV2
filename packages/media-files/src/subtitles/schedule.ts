const hourMs = 60 * 60_000;
const dayMs = 24 * hourMs;

/** Daily searches while a file is this many searches in, then weekly. */
export const dailyAttempts = 7;
/** After this many searches that found nothing, a file is only searched when asked. */
export const maxAttempts = dailyAttempts + 12;
/** A search that failed, rather than found nothing, is tried again after this long. */
export const failedRetryMs = 6 * hourMs;

/**
 * When to search again after `attempts` searches in a row found nothing: a day later for the first
 * week, then a week later, for about three months. Undefined once it gives up.
 */
export const nextSearchAt = (attempts: number, from: Date): Date | undefined => {
  if (attempts < 1 || attempts >= maxAttempts) return undefined;
  return new Date(from.getTime() + (attempts < dailyAttempts ? dayMs : 7 * dayMs));
};

/**
 * When to try again after a failure. OpenSubtitles may say when its limit resets; never sooner than
 * that, and never later than a day.
 */
export const retryAfterFailure = (from: Date, retryAt?: Date): Date => {
  const fallback = from.getTime() + failedRetryMs;
  if (retryAt === undefined || Number.isNaN(retryAt.getTime())) return new Date(fallback);
  return new Date(Math.min(Math.max(retryAt.getTime(), from.getTime()), from.getTime() + dayMs));
};
