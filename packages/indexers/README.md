# @arrhub/indexers

Indexer providers: Torznab, and Cardigann-style definitions for public sites, and the indexer
manager that searches them all at once. FlareSolverr is to follow.

## Torznab

`TorznabIndexer` implements `IndexerProvider` from `@arrhub/contracts` for any Torznab site,
including those behind Prowlarr or Jackett.

```ts
const indexer = new TorznabIndexer({
  indexerId,
  baseUrl: 'http://prowlarr:9696/1/',
  apiKey,
  minIntervalMs: 2000, // the default
  timeoutMs: 30_000, // the default
});
const results = await indexer.search({ mediaType: 'film', kind: 'film', title: 'Arrival' });
```

- **Address.** `/api` is added to `baseUrl` unless a part of its path is already `api`, so a
  site's address, a Prowlarr indexer and a Jackett feed all work.
- **Capabilities** are kept for a day. `test()` always asks again, then searches, because most
  sites answer `t=caps` without checking the key.
- **Categories** map to media types by their standard Newznab numbers. Anime is searched in the TV
  categories as well as 5070, and anime films in the film categories. A site's own numbers, from
  100000, map to nothing.
- **Searches** use one id when the site supports it: IMDb, then TMDB, for films, and TVDB, IMDb,
  then TMDB for episodes. Without one they use `t=search` with the title, or the site's own search
  with `q` when that is all it has.
- **Rate limit and timeout.** One request starts per interval, in order. A caller's signal cancels
  the wait and the request.
- **Keys.** The API key, any value in `baseUrl`, and anything that looks like a key in a result's
  links stay out of errors, `detailsUrl`, `guid` and `attributes`. A redirect that would take a
  key to another host is refused, and so is one from https to http.
- **Untrusted answers.** At most 10 MB after decompression. XML with a DTD is refused and custom
  entities are never expanded. An item without a name, a link or a size is skipped, and broken
  optional fields are left out. Links must be http, https or magnet.

`http.ts`, `rate-limiter.ts`, `secrets.ts` and `xml.ts` don't depend on Torznab, so the other
providers in this package can use them.

### Fixtures

`src/torznab/fixtures` holds no real keys. Some are files from upstream tests, which look like
recordings that someone cleaned up. Others are made up.

| File                  | Where it comes from                                                               |
| --------------------- | --------------------------------------------------------------------------------- |
| `animetosho.xml`      | Prowlarr test file `torznab_animetosho.xml`. Its hosts were changed to localhost. |
| `animetosho-caps.xml` | Prowlarr test file `torznab_animetosho_caps.xml`                                  |
| `hdaccess.xml`        | Prowlarr test file `torznab_hdaccess_net.xml`. Its passkey is `123456`.           |
| `morethantv.xml`      | Prowlarr test file `torznab_morethantv.xml`. Its ids and keys read `(removed)`.   |
| `thepiratebay.xml`    | Prowlarr test file `torznab_tpb.xml`, from Jackett                                |
| `newznab-caps.xml`    | Prowlarr test file `newznab_caps.xml`                                             |
| `unauthorized.xml`    | Prowlarr test file `unauthorized.xml`                                             |
| `prowlarr-caps.xml`   | Made up, in the shape of Prowlarr's caps                                          |
| `messy.xml`           | Made up, to test broken and unsafe items                                          |

The Prowlarr files are from `src/NzbDrone.Core.Test/Files/Indexers` in
[Prowlarr](https://github.com/Prowlarr/Prowlarr) at commit `55a3456`, under GPL-3.0.

## Cardigann-style definitions

`CardigannIndexer` implements `IndexerProvider` for a public, login-free site described by a YAML
definition in the format Prowlarr and Jackett use. It scrapes the site itself, so neither is needed.

```ts
const definitions = await builtInDefinitions(); // from definitions/*.yml, by id
const indexer = new CardigannIndexer({
  indexerId,
  definition: definitions.get('nyaasi')!,
  baseUrl: 'https://nyaa.si/', // the definition's first link by default
  settings: { prefer_magnet_links: false }, // the rest keep their defaults
});
const results = await indexer.search({ mediaType: 'anime', kind: 'text', text: 'Frieren' });
const page = await indexer.fetchDetails(results[0].detailsUrl); // for the language engine
```

`parseDefinition(yaml)` reads any other definition. It throws a `DefinitionError` when the
definition uses something the engine doesn't run, rather than run it half understood.

| Definition        | Site                              | Notes                                         |
| ----------------- | --------------------------------- | --------------------------------------------- |
| `bangumi-moe`     | Bangumi Moe, anime                | Its JSON API. It gives no seeder counts       |
| `internetarchive` | Internet Archive                  | Its JSON API. Every result says 1 seeder      |
| `knaben`          | Knaben, a meta-search engine      | Its JSON API, with a POST. Written for ArrHub |
| `nekobt`          | nekoBT, anime                     | Its Torznab feed, without an API key          |
| `nyaasi`          | Nyaa, anime and other Asian media | HTML                                          |
| `rutor`           | RuTor, Russian films and TV       | HTML. Its results carry no category           |
| `thepiratebay`    | The Pirate Bay                    | Its JSON API                                  |
| `yts`             | YTS, films                        | Its JSON API                                  |

Each file says where it comes from and what ArrHub changed. The Prowlarr ones are from
[Prowlarr/Indexers](https://github.com/Prowlarr/Indexers) under GPL-3.0.

- **Categories.** Each of the site's categories becomes one `IndexerCategory`, with the media types
  and platforms of the standard categories it maps to. A whole-number id is kept. Others, such as
  Nyaa's `1_2`, get a number from a hash of the id, from 1,000,000,000 up, which stays the same when
  the file changes. Results carry these numbers.
- **Game platforms.** The standard categories have no Switch, PS2 or GameCube, so a mapping can
  name its platforms with ArrHub's `platforms` key, as Knaben's and The Pirate Bay's do.
- **Searches.** A film search uses the IMDb id where the site takes one, and an episode search the
  TVDB id, or the IMDb id with `allowtvsearchimdb`. With an id the keywords are left empty, as in
  Prowlarr. Otherwise the keywords are `Title Year` or `Title S01E05`. Every path runs, and a
  release found twice is kept once.
- **Links.** Results link only to http, https or magnet addresses, without a login in them.
  Relative links are made whole against the site's address. A result with only a hash gets a magnet
  link with a few public trackers. Details links that look like they hold a key are dropped.
- **Requests** go through the Torznab provider's `HttpClient`, with its rate limit, timeout, size
  limit and redirect rules. POSTs, which it doesn't make, have their own client with the same
  limits that refuses redirects. The interval is 2 seconds, or the definition's `requestDelay` if
  that is longer, unless the config sets one.
- **Untrusted pages.** Patterns that nest repeats, such as `(a+)+`, are refused when a definition
  loads, and text is cut to 4 KB before filters run. At most 1,000 rows are read from a page. A
  Cloudflare challenge page reads as an `auth` error.
- **Tests.** `test()` searches without keywords and fails when no result can be read, which is
  how a changed site shows itself.

### What the engine runs

It runs the parts these definitions need, as Cardigann does:

- `links`, `requestDelay`, `caps` with `categories` or `categorymappings`, `modes` and
  `allowtvsearchimdb`, and `settings` of type `text`, `checkbox`, `select` and `info`.
- `search` with `path` or `paths`, each with `method`, `inputs`, `inheritinputs`, `categories` and
  `response` of `html`, `json` or `xml`, plus `inputs` and `keywordsfilters`.
- `rows` with `selector`, and for JSON `attribute`, `multiple`, `missingAttributeEqualsNoResults`,
  `count` and `:has(...)` or `:not(...)` filters.
- `fields` with `selector`, `attribute`, `text`, `optional`, `default`, `case` and `filters`. The
  fields read are `title`, `details`, `comments`, `download`, `magnet`, `infohash`, `size`, `date`,
  `seeders`, `leechers`, `peers`, `category`, `imdbid`, `grabs` and `files`. Others are only
  variables for later fields.
- Selectors: CSS for HTML and XML, matched against the whole page, with `:contains` and `:has`.
  JSON paths such as `data.movies`, `$[0].id` and `..title`, where `..` is the row's parent.
- Templates: `{{ .Name }}`, `if`, `else if`, `else`, `range`, `end`, `{{-` and `-}}`, and the
  functions `and`, `or`, `not`, `eq`, `ne`, `join`, `re_replace`, `index` and `len`. In a path,
  values are encoded for a URL.
- Filters: `append`, `prepend`, `replace`, `re_replace`, `regexp`, `split`, `trim`, `tolower`,
  `toupper`, `urldecode`, `urlencode`, `querystring` and `dateparse`.
- Patterns in .NET syntax, translated so that `\w`, `\b`, `\p{IsCyrillic}` and the like match
  every script as they do in .NET.

ArrHub adds two keys of its own: `platforms` on a category mapping, and `body` on a path, a JSON
body for a POST in which values are escaped for JSON.

### Left out

- Logins of every kind: `login`, cookies, passwords, API keys and private or semi-private sites.
- The `download` block, which reads the link from the details page, and `certificates`.
- `search.headers`, `search.error`, `preprocessingfilters`, `followredirect` and
  `queryseparator`.
- `rows.after`, `rows.remove`, `rows.dateheaders` and `rows.filters`, and `remove` on a field.
- The filters `timeago`, `fuzzytime`, `timeparse`, `diacritics`, `htmldecode`, `htmlencode`,
  `jsonjoinarray`, `hexdump`, `strdump`, `validfilename` and `validate`, and dates written as
  words, such as `3 hours ago`.
- Template pipes, `with`, `printf` and other Go functions. Inside `range`, only `.` is the item.
- .NET pattern features with no JavaScript match: inline options other than a leading one, atomic
  groups, `\G` and class subtraction.
- The `.Query` variables for music and books, and searches by TMDB, TVMaze and other ids.

### Fixtures

`src/cardigann/fixtures` is made by hand in the shape each definition's selectors and fields
expect, with made-up releases, hashes and ids. Neither Prowlarr nor Jackett has saved pages that
these definitions read: Prowlarr's only Nyaa file is its RSS feed. No site was contacted to make
them.

| File                                           | Shape                                                   |
| ---------------------------------------------- | ------------------------------------------------------- |
| `bangumi-moe.json`                             | Bangumi Moe's search answer                             |
| `internetarchive.json`                         | The Internet Archive's `advancedsearch.php` answer      |
| `thepiratebay.json`, `thepiratebay-empty.json` | apibay's `q.php` answer, and its "no results" row       |
| `yts.json`, `yts-empty.json`                   | YTS's `list_movies.json`, with a film without torrents  |
| `knaben.json`                                  | Knaben's API answer, as Prowlarr's `Knaben.cs` reads it |
| `nekobt.xml`                                   | nekoBT's Torznab feed                                   |
| `nyaasi.html`                                  | Nyaa's search page                                      |
| `rutor.html`                                   | RuTor's search page                                     |

### Live test

`src/cardigann/live.test.ts` asks the real sites. It is skipped unless `ARRHUB_LIVE_INDEXERS` is
set by hand to `all` or to ids such as `nyaasi,yts`. Never set it in CI.

```sh
ARRHUB_LIVE_INDEXERS=nyaasi pnpm --filter @arrhub/indexers test
```

## Indexer manager

`IndexerManager` keeps one provider for each enabled indexer, so each keeps its own rate limit
between searches, and searches them all at once.

```ts
const manager = new IndexerManager({ definitions, health: database.indexers });
manager.sync(stored); // after every change: [{ indexer, apiKey }]
const { results, searched, errors } = await manager.searchAll(query, { signal });
```

- **Sync.** A provider is rebuilt only when its kind, definition, address or key changes. A
  disabled or deleted indexer is dropped. One that can't be built is left out and returned.
- **searchAll** asks each provider for its capabilities, skips it when no category fits the
  query's media type and platform, then searches. Every indexer runs at once with its own timeout,
  60 seconds by default, which covers waiting for its rate limit. A failure becomes a `PluginError`
  in `errors` and leaves the other results. `onOutcome` reports each indexer as it finishes.
- **Cancelling** the signal cancels every indexer's call, and `searchAll` rejects with its reason.
- **De-duplication** keeps the first of each torrent, in the order of the providers: the same info
  hash, any case, or without one the same download link.
- **Health.** With a `HealthStore`, each provider records how long each search and test took, and
  each failure, including a timeout or a failure to read capabilities. A search the caller cancels
  isn't counted. An unexpected error is stored as "the indexer failed in an unexpected way", so
  what it said stays out.
- `searchAll(providers, query)` also works on its own, such as on the providers in the server's
  registry, which are the manager's.
