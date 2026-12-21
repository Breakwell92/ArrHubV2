// Playwright's global setup for phase 2: the phase 1 stack, holding the anime of releases.ts.
import { setUpStack } from '../src/stack.js';
import { sharePhase2 } from './context.js';
import { englishTranslated, releases } from './releases.js';
import { seedAnime } from './seed.js';

export default function globalSetup(): Promise<() => Promise<void>> {
  return setUpStack({
    releases: Object.values(releases),
    categories: [englishTranslated],
    seed: seedAnime,
    share: (seeded, paths) => {
      sharePhase2({ ...seeded, ...paths });
    },
  });
}
