# @arrhub/search

Filters, scoring, and search and grab orchestration. So far, the quality parts and the rule half of
release selection: pure functions with no I/O, which the orchestrator calls.

```ts
import { checkSize, defaultProfiles, qualities } from '@arrhub/search';

checkSize(release, profile, { mediaType: 'series', minutes: 45, episodes: 10 });
// { ok: true, range: { minutes: 450, episodes: 10, estimated: false, minBytes, maxBytes, ... } }
```

- **`qualities`** lists every quality a profile can allow, worst to best, with the parser's names.
  WEB-DL and WEBRip of one resolution share an order, as in Radarr.
- **`defaultProfiles(mediaType)`** gives Radarr's default profiles for films and Sonarr's for series
  and anime, with their default size limits. The server adds them when it has no profiles.
- **`checkSize(release, profile, runtime)`** checks a release against its quality's size limit. The
  limit is MB per minute, so it is multiplied by the runtime of everything in the release:
  - A film's runtime, or one episode's runtime times the episodes the release holds. The name gives
    the episodes, except for a season pack or a complete batch, where `runtime.episodes` must.
    Without it, the pack is refused as `unknown_episodes`, as Sonarr refuses an unknown runtime.
  - With no runtime yet, it guesses 110 minutes for a film (Radarr), 45 for an episode (Sonarr) and
    24 for anime, and marks the range `estimated`.
  - It skips a release with no size, a quality with no limit, and specials, as Sonarr does.
- **`sizeLimitInGb`**, **`mbPerMinuteToGb`** and **`gbToMbPerMinute`** convert for a runtime. A GB
  is 1024 MB and a MB 1024 × 1024 bytes, as in Radarr, Sonarr and v1.
- **`sizeTierOf`** and **`setTierLimit`** carry over v1's sliders: one per resolution tier, with
  remux apart, setting the same limit on every allowed quality in the tier.

## Hard filters, rule score and shortlist

```ts
import { buildShortlist, nearestOffers } from '@arrhub/search';

const title = { profile, runtime: { mediaType: 'film', minutes: 110 }, languagePreference };
const { entries, rejected, scores } = buildShortlist(releases, title, { minSeeders: 1, blocklist });
if (entries.length === 0) nearestOffers(releases, title, { minSeeders: 1, blocklist });
```

The shortlist is shown to the AI pick, so it is built only from release data: names, parsed fields,
sizes, seeders, indexer, dates and language verdicts. Never pass metadata into it.

- **Hard filters** each pass or give a code and a reason with the numbers: `checkQuality` (allowed
  by the profile), `checkReleaseSize` (`checkSize`'s answer, `unknown_episodes` included),
  `checkSeeders` (at least `minSeeders`, 1 by default; no count passes, as in Radarr),
  `checkBlocklist` (same release, torrent, or name at the entry's indexer) and `checkLanguage`.
  Language is a hook: it passes everything until the language engine fills it in phase 2.
  `checkRelease` runs them all and lists every failure.
- **`scoreRelease`** gives up to 100 points, in parts that `explainScore` puts in words:

  | Part       | Weight | Full points for                                                    |
  | ---------- | -----: | ------------------------------------------------------------------ |
  | quality    |     50 | the best quality in the profile, falling evenly to 0 for the worst |
  | size       |     20 | the preferred size, falling to 0 at the minimum and maximum        |
  | seeders    |     15 | 100 or more, on a log scale                                        |
  | reputation |     10 | a trusted release group; neutral (5) until phase 2                 |
  | age        |      5 | a new release, halving each year; neutral with no date             |

  With no size range to compare with, size is neutral. Weights can be changed in the options.

- **`buildShortlist(releases, title, options)`** returns the top 10 that pass every filter, best
  first, each with its score parts as `reasons`, and every rejected release with its first failure.
  Ties go to more seeders, then the smaller release. The contract has no code for
  `unknown_episodes`, so it is filed under `too_big` with its own reason.
- **`nearestOffers`**, for when nothing meets the requirements, gives up to two entries with
  `meetsRequirements: false`: the release least over its size limit (as a share of the limit), with
  how far over, and the best release one quality tier below the profile's lowest, within Radarr's
  or Sonarr's default size for its quality. The tiers are other, SD, 720p, 1080p and 2160p. Neither
  offer relaxes language, the blocklist or seeders.

The quality order, default sizes and profiles, and size rules come from Radarr and Sonarr, under the
GPL-3.0. Each file names its source.
