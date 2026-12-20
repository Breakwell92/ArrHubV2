# @arrhub/indexers

Indexer providers: Torznab now, with Cardigann-style definitions, FlareSolverr and the indexer
manager to follow.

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
