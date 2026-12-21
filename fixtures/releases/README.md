# Golden release names

1357 film, series, anime and game release names with the answers the parser and the language engine
should give. One case per line in `film.jsonl`, `series.jsonl`, `anime.jsonl` and `games.jsonl`.
Tests read them with:

```ts
import { loadReleaseCases } from '@arrhub/contracts/testing';

const cases = loadReleaseCases({ mediaType: 'anime', tag: 'dub' });
```

The schema is in `packages/contracts/src/testing/release-case.ts`. A bad line fails with its file and
line number.

## What a label means

Every label comes from evidence: the value the upstream test expects, or what the name and listing
say to a person reading them. No label was produced by a parser.

- **A missing key in `expected` is not labelled.** Skip it. `null` or `[]` means the name has none, so
  a parser that finds one is wrong. In `ParsedRelease` that is an absent field.
- **`language.name`** is what the name alone says, which is all that stage 1 can be judged on. `audio`
  and `subtitles` match `audioLanguages` and `subtitleLanguages`. `null` means it names none.
- **`language.name.claims`** are words that don't name a language: `dual_audio`, `multi_audio`,
  `dubbed`, `original_audio`, `subbed`, `multi_subs` and `raw`. "Dual Audio" is a claim, not Japanese
  and English: some cases here are Japanese and Portuguese.
- **`language.actual`** is what is in the release, for judging the whole engine. It is there only when
  the listing settles it. `basis` and `evidence` say how. `null` for audio or subtitles means unknown,
  and `[]` means none. `partial` means the audio listed is there, but there may be more.
- **`listing`** is the input for stages 2 and 3: the category, the lines of the description about
  tracks and format, and the file list. The description is an excerpt and can stop short. Sizes are
  rounded by the site. `filesOmitted` counts the files left out of a long list.

Compare titles without case or punctuation. When a name has several titles, `title` is the first and
`alternativeTitles` the rest. The name doesn't say which is the main one, so compare them as a set.

### Choices the labels follow

- Season markers are not part of the title: `Show S2 - 03` is season 2 with absolute episode 3. A
  number that belongs to the title stays there.
- `complete` is true for whole seasons and whole shows, and false for single episodes, extras and
  parts of a season. It is not labelled for films, or when the name doesn't say.
- Upstream tests assert a few fields each, so their cases label only those. Where Radarr or Sonarr
  counts subtitles as a language, the case has them as subtitles instead.
- RuTor's letters `D`, `P`, `L` and `A` are kinds of Russian translation track. They are a `dubbed`
  claim, because the name doesn't say Russian.
- `VOSTFR` is original audio with French subtitles. `Eng-Subs` and "English-translated" are subtitles.
- A commentary track doesn't count as audio in its language.
- `languageTokens` is not labelled, because nothing says yet where one token ends and the next starts.
  A name with a claim or a language must give at least one, and one tagged `name_says_nothing` none.

### Quality and source names

Qualities follow Radarr: `WORKPRINT`, `CAM`, `TELESYNC`, `TELECINE`, `DVDSCR`, `REGIONAL`, `SDTV`,
`DVD`, `DVD-R`, `BR-DISK`, `Raw-HD`, `Remux-1080p`, `Remux-2160p`, and `HDTV`, `WEBDL`, `WEBRip` and
`Bluray` with a resolution, such as `WEBDL-1080p`. Sonarr's "Bluray-1080p Remux" is `Remux-1080p`.

Sources are `CAM`, `TELESYNC`, `TELECINE`, `WORKPRINT`, `DVD`, `TV`, `WEB-DL`, `WEBRip`, `BluRay` and
`Remux`. A plain `WEB` is `WEB-DL`, and `BRRip`, `BDRip` and `BD` are `BluRay`.

When a listing's name has no source, the quality is not labelled. Radarr and Sonarr assume HDTV
there, and the upstream cases keep that.

### Tags

| Tag                                    | Meaning                                                       |
| -------------------------------------- | ------------------------------------------------------------- |
| `dub`                                  | Anime that matters for picking a dub, silent names included   |
| `name_says_nothing`                    | No language and no claim in the name                          |
| `no_english_audio`                     | The listing shows there is none                               |
| `subs_not_dub`                         | A language in the name or listing is subtitles, not audio     |
| `dub_only`, `dub_language_unnamed`     | Only the dub, or a dub in a language the name leaves out      |
| `dual_without_english`                 | Two languages, neither of them English                        |
| `mixed_episodes`                       | Not every episode has the same languages                      |
| `external_audio`, `external_subs`      | Separate track files                                          |
| `season_pack`, `multi_season`, `daily` | What the release covers. `multi_episode` and others are alike |

The other tags mark odd names, such as `number_in_title` and `chinese_group`.

## Sources

| Source                                     | Cases | What was used                                  |
| ------------------------------------------ | ----- | ---------------------------------------------- |
| [Sonarr](https://github.com/Sonarr/Sonarr) | 614   | Parser tests at commit `f8e9c8e6c363`, GPL-3.0 |
| [Radarr](https://github.com/Radarr/Radarr) | 314   | Parser tests at commit `20851c9cdf74`, GPL-3.0 |
| [Nyaa](https://nyaa.si)                    | 187   | Names, categories, descriptions, file lists    |
| [Knaben](https://knaben.org)               | 82    | Names only                                     |
| [RuTor](https://rutor.info)                | 59    | Names and descriptions                         |
| Invented for ArrHub                        | 101   | Game names after real habits, listings made up |

The upstream names and expected values are by the Radarr and Sonarr contributors, under the GPL-3.0,
like this repository. `source.tests` gives the file and test of each. Many of their names are
invented.

The listings were read on 2026-12-20 from public pages. nekoBT's `robots.txt` refuses AI crawlers, and
The Pirate Bay and YTS could not be reached, so nothing comes from them directly. Some Knaben names
are YTS releases.

### Games

`games.jsonl` is invented: no real listing is behind it, and the titles are made up. Each name
follows a real habit, which `source.pattern` names: scene PC names that are English unless a word
such as `GERMAN` or `MULTi9` says otherwise, Switch scene names such as `EUR.MULTi5.NSW` and
`JPN.NSW`, No-Intro names such as `(Europe) (En,Fr,De)` and `(Japan)`, repackers and Asian
releases. The listing's description is invented with the case and settles `language.actual`, or the
name's own language list does. For a game, audio is the game's languages, spoken or written.

Region words such as `EUR` and `JPN` are not language claims, so a name with only a region is
`name_says_nothing`. Tags such as `region_only`, `japan`, `multi_count`, `language_list`,
`scene_pc` and `group_habit` say what the name rests on.

## Adding a case

Copy a line, change it and give it a new `id`. Label only what you can point to, and leave the rest
out: a wrong label costs more than a missing one. Never add magnet links, info hashes, uploader names,
email addresses or tracker URLs. The tests check for most of these.
