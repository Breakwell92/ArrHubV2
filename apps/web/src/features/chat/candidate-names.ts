import { shallowReactive } from 'vue';
import { api } from '@/api';

/*
 * Names for the candidate handles (`cand_…`) that find_title gives for films and series. The
 * server keeps what TMDB said behind each handle for a while, and shows it to the person only.
 * These names are for the screen: they never go into a chat message.
 */

export type CandidateName = { title: string; year?: number } | 'expired';

const names = shallowReactive(new Map<string, CandidateName>());
const asked = new Set<string>();

/** Forgets every name, for tests. */
export const forgetCandidateNames = () => {
  names.clear();
  asked.clear();
};

export const useCandidateNames = () => {
  /** Looks up the handles not asked for yet. Call it from a watcher, not while rendering. */
  const load = (handles: readonly string[]) => {
    for (const handle of handles) {
      if (asked.has(handle)) continue;
      asked.add(handle);
      api.discovery
        .candidate({ params: { handle } })
        .then(({ title, year }) =>
          names.set(handle, { title, ...(year !== undefined && { year }) }),
        )
        // Gone after an hour, or never known.
        .catch(() => names.set(handle, 'expired'));
    }
  };

  /** Undefined while it loads. */
  const nameOf = (handle: string): CandidateName | undefined => names.get(handle);

  return { load, nameOf };
};
