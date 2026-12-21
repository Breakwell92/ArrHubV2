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
  Language is a hook, which the language gate below fills. Without it, every language passes.
  A pass can carry a rank, which orders the shortlist before the score.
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

## Search and grab orchestrator

```ts
import { rulePick, SearchOrchestrator } from '@arrhub/search';

const orchestrator = new SearchOrchestrator({
  modules: registry.mediaTypes, // media modules, by media type
  indexers: registry.indexers, // indexer providers
  fanOut: searchAll, // from @arrhub/indexers
  store: database, // the repositories it uses
  downloads: { client, beforeGrab, category },
  pick: rulePick({ autoPickClosest: () => true }),
  events,
});
```

It knows no media type: the title's media module builds the queries, parses and matches the
releases, and the episodes a search covers come from the library. The server's `search` and `grab`
features use one orchestrator between them.

- **`startInteractive(target)`** answers at once with a search that is `running`, and fills it in
  as each indexer answers, publishing `search_progress`. It runs every query the module gives, then
  stores the shortlist and adds `pick`, what V2 itself would grab. `getSearch(id)` reads it. Searches
  are kept in memory for six hours, a hundred at most.
- **`grabFromSearch(searchId, releaseId)`** grabs any release the search found, rejected ones
  included, and records the choice as a `user` pick: the manual pick feedback.
- **`automatic(target)`** searches query by query until something passes, then lets the pick step
  choose. When nothing passes, the two nearest offers go to Needs attention and nothing is grabbed,
  unless the title waits for a match. An open item of the same kind is refreshed, not repeated.
- **`searchWanted()`**, run by a job, searches for what each monitored title lacks (`wantedTargets`):
  a film with no file, a whole missing season once it has aired, or single missing episodes.
- **`syncRecent()`**, run by a job, reads each indexer's newest releases with an empty text query,
  as Radarr and Sonarr read RSS, and grabs what a wanted title needs. It raises nothing unless the
  pick step asks.
- Both jobs skip a title while the user is choosing for it in Needs attention, or a grab for it is
  still on its way.

Before each search, each indexer's own minimum seeders applies, and a release that doesn't match
the title or the scope is rejected as `wrong_title`. A title with no quality profile uses its kind's
HD-1080p default.

A grab runs the VPN check first, then fetches the torrent from its indexer and sends it with the
media type's category and the tag `grabTag(grabId)`. It records the grab, as `failed` if the client
refuses it, and publishes a `grab` event either way.

### The language gate

```ts
const pipelines = languagePipelines({ stages, store: database.releases, threshold });
const language = new LanguageGate({ ...pipelines, settings, autoGrab });
new SearchOrchestrator({ ...deps, language });
```

It judges each release with the language engine by the title's effective preference: its own, else
its type's default (anime: English preferred). Under "any language" nothing is judged.

- **Filter.** Only releases that pass every other filter and make the shortlist or the offers are
  judged, with the stages below cost tier 2 (the name and the indexer). `decide` from
  `@arrhub/language` sorts each: a sure wrong language is rejected as `language`, with the verdict
  in words; a full match ranks first, a fallback next, and an unsure release last. The search's
  releases carry each `verdict` and `languageMatch`.
- **Policy.** It wraps the pick step. Under "Always ask" every pick goes to Needs attention as
  `approval_required`. Otherwise a sure pick is grabbed with its verdict, and an unsure one is
  judged again with every stage, including the file list (tier 2) and the AI judge (tier 3), before
  anything is sent. That runs only once the grab's VPN check (`checkVpn`) passes, since looking
  inside a torrent joins its swarm; when it fails, nothing is added and the item says why. Sure then, it is grabbed; still unsure, it goes to Needs attention as
  `low_confidence`; the wrong language, the pick step chooses again without it.
- **Held torrent.** The file list stage keeps the torrent it added for an unsure pick stopped in the
  client (`held`). If the pick is grabbed, `downloads.takeHeld` hands it over and the grab starts it
  with its own category and tag instead of adding it again; otherwise it is removed.

### The pick step

```ts
interface PickStep {
  pick(input: PickInput, options?: CallOptions): Promise<PickDecision>;
}
```

The orchestrator hands the pick step the shortlist and acts on its decision: `grab` a release, or
`ask`, which adds the shortlist to Needs attention as `approval_required`, `low_confidence` or
`ai_unreachable`. Phase 1's `rulePick` takes the top rule score while "Auto-pick closest match" is
on, as it is by default, and asks otherwise. The AI pick in phase 2 is another `PickStep`, passed in
its place.

Its input holds release data only: names, parsed fields, size, seeders, indexer, date, and the
shortlist entry with its rule score parts. `toPickRelease` copies just those fields. Never add the
title, its overview or anything else from a metadata provider: TMDB's terms forbid it.

## Needs attention

```ts
import { AttentionActions, AttentionList } from '@arrhub/search';

const list = new AttentionList({ store: database.attention, events });
list.raise({ titleId, kind: 'failed_check', releaseId, message, offers: [] });
await new AttentionActions({ list, responder }).act(itemId, { action: 'keep_anyway' });
```

Everything that waits for the user's choice instead of a guess. The orchestrator keeps its own
`AttentionList`, as `orchestrator.attention`, and the server shares it through `app.attention`.

- **`raise`** adds an item, or refreshes the open one that asks the same question: its message,
  offers, shortlist, release, confidence and verdict are all replaced, and absent ones cleared. A
  title has one open item of each kind, and one choice (`nothing_meets_requirements`,
  `approval_required`, `low_confidence`, `ai_unreachable`) at a time, so a newer choice resolves the
  older one. A failed check is one for each release. Items about the server, such as the VPN, are one of each kind. Each raise sends
  `attention_added` with the open count; a refreshed item keeps its id.
- **`resolve`** keeps the item as history and sends `attention_resolved` once.
- **`list`** pages open and resolved items, newest first, with the title's name and the releases.
- **`act`** checks the item, does the action, then resolves it. If the action fails, the item stays
  open. The kinds allow the actions in `attentionActions` from the contracts:

  | Action           | What it does                                                                                                                                                                                                                                              |
  | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `grab`           | Grabs the item's release or one of its offers as the user's choice. The VPN check applies; the language gate doesn't.                                                                                                                                     |
  | `search_again`   | Searches for what the title still needs. First it blocklists a release the user turned down (`low_confidence`, `approval_required`), or fails a failed check's grab, which removes and blocklists it. For the server's VPN item, it checks the VPN again. |
  | `keep_anyway`    | Resolves the item and keeps the file.                                                                                                                                                                                                                     |
  | `wait_for_match` | Turns on the title's "wait for a match", so it keeps searching without asking.                                                                                                                                                                            |
  | `dismiss`        | Resolves the item.                                                                                                                                                                                                                                        |

  `actions.handle(kind, action, handler)` replaces what an action does for one kind.
