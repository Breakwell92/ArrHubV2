# @arrhub/search

Filters, scoring, and search and grab orchestration. So far, the quality parts: pure functions with
no I/O.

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

The quality order, default sizes and profiles, and size rules come from Radarr and Sonarr, under the
GPL-3.0. Each file names its source.
