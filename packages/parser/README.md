# @arrhub/parser

Reads release names. Pure functions, with no I/O.

```ts
import { animeReleaseParser, filmReleaseParser, seriesReleaseParser } from '@arrhub/parser';

seriesReleaseParser.parse('Show.S01E01-E02.German.DL.1080p.WEB.H264-GRP');
// title 'Show', seasons [1], episodes [1, 2], quality 'WEBDL-1080p', codec 'h264',
// audioLanguages ['de'], languageTokens ['German', 'DL'], releaseGroup 'GRP'
```

Each is a `ReleaseParser` from `@arrhub/contracts`. They never throw: a name that can't be read comes
back with little more than `rawTitle`.

The rules come from Radarr and Sonarr, under the GPL-3.0. Each file names its source.

- **Quality and source** use the names in `fixtures/releases/README.md`. A name with a resolution and
  no source gets a TV quality, as in Radarr and Sonarr, but no `source`.
- **Codec** uses ffprobe's names: `h264`, `hevc`, `av1`, `vvc`, `xvid`, `divx`, `vc1`, `mpeg2`.
- **Languages** are only what the name says. `languageTokens` keeps the words as written, including
  those that name no language, such as `Dual-Audio`. The language engine decides what they mean.
- **Mini-series** without a season are season 1. `E1206` of a daily soap is an absolute episode.
- Only the first 1,000 characters are read.

## Anime

`animeReleaseParser` reads fansub and tracker names, which number episodes from the start of the show.

```ts
animeReleaseParser.parse('[SubsPlease] Sousou no Frieren - 28v2 (1080p) [A1B2C3D4].mkv');
// title 'Sousou no Frieren', absoluteEpisodes [28], version 2, releaseGroup 'SubsPlease'
```

- **Numbers** are tried from the clearest kind to the vaguest, wherever they are in the name:
  `S01E05`, `S2 - 03`, `S01`, `Episode 5`, `- 12`, `[12]`, then a bare `12`. A season pack, or
  `Batch` or `Complete` without episode numbers, sets `complete`. `12.5` and `00` are specials with no number of their own.
- **Parts**: `Part 2`, `Cour 4`, `2nd Cour` and `Part II` give `part`, the part of a season the
  name holds. A part in the notes after the numbers names something else, such as an arc, and is not
  read. `findPart` reads one from any title.
- **Titles** come from the text before the numbers, from `[Title]` in Chinese names, and from the
  notes after them: `(Other Title)`, `| Other Title`, and text after the last bracket. Titles in Latin
  letters come first.
- **Extras**: OVA, OAV and OVD are `ova`, ONA is `ona`, Movie and 劇場版 are `movie`, and Specials,
  NCOP, NCED and season 0 are `special`.
- **Languages** add Chinese subtitle tags (`CHS`, `BIG5`, `简繁内封`), `OmU`, `OmeU`,
  `English-translated` and `Softsubs` to the shared rules. Claims such as `Dual-Audio` give no
  language. On a `BDMV` disc, `JPN` says where the disc was made, so it gives no audio.
- **Quality**: `[Web]` alone is a WEB-DL, 720p when no resolution is given, as in Sonarr. A frame
  size such as `1920x1080` gives the resolution.

## Music

`musicReleaseParser` reads scene names (`Artist_Name-Album_Title-WEB-FLAC-2020-GRP`) and tracker
names (`Artist - Album (2020) [FLAC 24-96] [GRP]`). Its rules are ArrHub's own: Lidarr reads names
through MusicBrainz instead.

```ts
musicReleaseParser.parse('Radiohead - OK Computer (Remastered 2011) (1997) [FLAC 24-96]');
// title 'OK Computer', year 1997, edition 'Remastered 2011', quality 'FLAC 24bit',
// music { artist 'Radiohead', format 'flac', lossless true, bitDepth 24, sampleRateKhz 96 }
```

- **Artist and album**: the artist is before the first `-`, or the scene name's first part.
  Without either, the whole title is the album. `VA` is `Various Artists`. A year at the start of
  the album is the album's name, as in `1989`. Brackets about the edition (`Deluxe Edition`,
  `Remastered 2011`) go to `edition`; other brackets stay in the album.
- **Discographies** (`Discography`, `Complete Studio Albums`, `12 Albums`) set `discography`, with
  the years they span, and have no album or year.
- **Quality** is named by format and bitrate, as `musicQualities` lists them: `MP3-320`, `MP3-V0`,
  `AAC-256`, `FLAC`, `FLAC 24bit`. A bit depth or `Lossless` without a format is FLAC, and a scene
  name without one is MP3, as the scene's MP3 section leaves it out.
- **Source**: CD, WEB (and stores such as Qobuz), Vinyl, Cassette, SACD, DVD and Blu-ray, read only
  after the album.

## Folders

| Folder       | What is in it                                                           |
| ------------ | ----------------------------------------------------------------------- |
| `src/common` | Cleaning, titles, quality, languages, editions and groups, for any kind |
| `src/film`   | Where a film's title ends, and its year                                 |
| `src/series` | Seasons, episodes and air dates                                         |
| `src/anime`  | Absolute episodes, versions, extras, titles in several scripts          |
| `src/music`  | Artist, album, discographies, audio formats, bitrates and sources       |

## Tests

`src/golden.test.ts` runs every film, series and anime name in `fixtures/releases`. A name passes only when
all of its labels match, and 95% of each kind have to. The ones that fail are in
[KNOWN_ISSUES.md](KNOWN_ISSUES.md), and the test keeps that list exact.

To speed up a rule or add one, keep every repeat in a pattern bounded, and never put one open repeat
inside another. `src/limits.test.ts` checks the speed on long hostile names.
