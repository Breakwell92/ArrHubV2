# @arrhub/parser

Reads release names. Pure functions, with no I/O.

```ts
import { filmReleaseParser, seriesReleaseParser } from '@arrhub/parser';

seriesReleaseParser.parse('Show.S01E01-E02.German.DL.1080p.WEB.H264-GRP');
// title 'Show', seasons [1], episodes [1, 2], quality 'WEBDL-1080p', codec 'h264',
// audioLanguages ['de'], languageTokens ['German', 'DL'], releaseGroup 'GRP'
```

Both are a `ReleaseParser` from `@arrhub/contracts`. They never throw: a name that can't be read comes
back with little more than `rawTitle`.

The rules come from Radarr and Sonarr, under the GPL-3.0. Each file names its source.

- **Quality and source** use the names in `fixtures/releases/README.md`. A name with a resolution and
  no source gets a TV quality, as in Radarr and Sonarr, but no `source`.
- **Codec** uses ffprobe's names: `h264`, `hevc`, `av1`, `vvc`, `xvid`, `divx`, `vc1`, `mpeg2`.
- **Languages** are only what the name says. `languageTokens` keeps the words as written, including
  those that name no language, such as `Dual-Audio`. The language engine decides what they mean.
- **Mini-series** without a season are season 1. `E1206` of a daily soap is an absolute episode.
- Only the first 1,000 characters are read.

## Folders

| Folder       | What is in it                                                           |
| ------------ | ----------------------------------------------------------------------- |
| `src/common` | Cleaning, titles, quality, languages, editions and groups, for any kind |
| `src/film`   | Where a film's title ends, and its year                                 |
| `src/series` | Seasons, episodes and air dates                                         |

## Tests

`src/golden.test.ts` runs every film and series name in `fixtures/releases`. A name passes only when
all of its labels match, and 95% of each kind have to. The ones that fail are in
[KNOWN_ISSUES.md](KNOWN_ISSUES.md), and the test keeps that list exact.

To speed up a rule or add one, keep every repeat in a pattern bounded, and never put one open repeat
inside another. `src/limits.test.ts` checks the speed on long hostile names.
