# @arrhub/mcp

ArrHub's MCP server, so a local AI model can use ArrHub. It is a thin layer over the V2 API: each tool calls the REST API in process and answers with what the model needs.

## The endpoint

The server serves MCP at `/mcp`, over Streamable HTTP, built against MCP revision 2026-07-28 with the official TypeScript SDK (`@modelcontextprotocol/server` and `/client` 2.x). It is stateless: every request gets a fresh MCP server, and nothing is kept between requests. Clients of the 2025 revisions get the SDK's stateless fallback.

- **Its own token.** Settings make it with `POST /api/ai/mcp/token`, which shows it once and keeps only its SHA-256 hash. Making a new one ends the old one. Until there is a token, `/mcp` answers 401. Device and admin tokens don't work there, and the MCP token doesn't work anywhere else.
- **Home network only, by default.** While `homeNetworkOnly` is on (`PATCH /api/ai/mcp`), `/mcp` answers 403 to any request from outside loopback, the private LAN ranges and Tailscale. `ARRHUB_MCP_HOME_NETWORKS` (`mcpHomeNetworks` in the file) replaces that list, such as `192.168.1.0/24,100.64.0.0/10`. A proxy on the same computer, such as `tailscale serve`, connects from loopback, so the addresses in `X-Forwarded-For` and `Forwarded` must be inside too. A request through Tailscale Funnel is always outside.
- **Not for web pages.** A request whose `Origin` is another site gets 403.

## arrhub-mcp, for clients that only start programs

`arrhub-mcp` serves MCP on stdio and forwards every tool call to the endpoint. Give it the address and token:

```json
{
  "command": "node",
  "args": ["/path/to/packages/mcp/dist/stdio/cli.js"],
  "env": { "ARRHUB_MCP_URL": "http://192.168.1.10:4848/mcp", "ARRHUB_MCP_TOKEN": "arrhub_mcp_..." }
}
```

`--url` and `--token` work too, but other programs can read arguments from the process list. It speaks 2026-07-28 and 2025 on stdio, and 2026-07-28 to the server. A confirmation goes to the stdio client and its answer back to the server, so the wrapper keeps no state.

## Adding a tool

Add one file, `src/tools/<name>.ts`, named after the tool. The server loads every file in that folder, so no shared list changes. The built server loads `dist/tools/*.js` the same way.

```ts
import { z } from 'zod';
import { confirm } from '../registry/confirm.js';
import { defineTool, jsonReply } from '../registry/tool.js';

export default defineTool({
  name: 'grab_release',
  description: 'Sends a release to the download client.',
  input: z.object({ searchId: z.string(), releaseId: z.string() }),
  sources: ['release-names', 'indexers'],
  annotations: { destructiveHint: false },
  run: async ({ searchId, releaseId }, { api, mcp }) => {
    const confirmed = confirm(mcp, `Grab release ${releaseId}?`);
    if (confirmed !== true) return confirmed;
    return jsonReply(await api.search.grab({ body: { searchId, releaseId } }));
  },
});
```

- `api` is the typed client of `@arrhub/contracts/client`, with full rights. Use it rather than the database.
- `confirm` asks the person to confirm through MCP elicitation. The first call answers with a request for input, and the client calls the tool again with the answer. A 2025 client gets a real elicitation request on stdio. Over stateless HTTP a 2025 client can't be asked, so the tool answers an error and changes nothing.
- A thrown error becomes an error answer the model can read. The message goes to the model, so keep secrets out of it.

## TMDB data never reaches a model

TMDB's terms forbid AI use (see `CLAUDE.md`). IGDB is held to the same rule: the Twitch Developer Services Agreement, which covers IGDB's API, forbids making its data available to any third party without Twitch's written permission (section VI.C), and a model host is a third party. So everything below about TMDB holds for IGDB too, and `igdb` is refused as a source as `tmdb` is. MusicBrainz's core data is CC0 and may be used, as the `musicbrainz` source; its cover art may not. No tool may put anything from TMDB in its answer: titles, overviews, images, ratings, cast, alternative titles, ids, or anything stored from them. Build answers from release names, indexer data, file lists, the user's own words and settings, and other sources such as AniList.

Two checks back this up:

- Each tool says where its answer comes from in `sources`. The loader refuses a tool with a source outside the allowed list, and `tmdb` will never be on it.
- Every answer, and every request for input, is searched for what only TMDB gives ArrHub: TMDB ids and addresses, and fields such as `overview`, `posterUrl` and `alternativeTitles`. An answer with any of them is held back, and the log says where it was.

The second check can't tell where a plain string came from, so a title name from TMDB would pass it. It catches slips. It is not permission.

### Candidate handles: `tmdb-handles`

Finding a film or series means searching TMDB, so `find_title` searches on the server and the model gets opaque candidate handles (`cand_...`) instead of what TMDB said. The server keeps each handle's title in memory for an hour (`apps/server/src/routes/discovery`), and the web UI shows the person its name with `GET /api/discover/candidates/:handle`, which no tool answers the model with. `add_title` takes a handle in place of ids and asks the server for them, and the ids don't go back to the model.

Such a tool declares the source `tmdb-handles`, never `tmdb`, which stays refused. The loader lets `tmdb-handles` through only with an `output` shape (`src/registry/output.ts`) that:

- has only strict objects, so no field outside the shape can be sent, and nothing it can't look inside, such as a record;
- has no key the TMDB guard looks for, and none that names a title or its ids, such as `title`, `releaseDate`, `externalIds`, `ids`, `imdb` or `genres`;
- puts nothing beside a `handle` but `type` or `mediaType`, `state` and `titleId`.

Every answer of a tool with an `output` is then checked before it is sent: its structured content must parse with the shape unchanged, and its text must be that content as JSON and nothing more. An answer that doesn't fit is held back and logged, as a TMDB leak is. Error answers are the tool's own words, and the TMDB guard checks them as usual.

## The read tools

Four tools let the model look without changing anything. Each answers compact JSON, with lists capped by a `limit` input, and names things by ArrHub id. None sends a key, a passkey, a link from an indexer, or a path on this server. Text that ArrHub wrote, such as an error or a reason, has links, keys and paths taken out (`scrubText` in `explain_release.ts`).

The rule for names: when it can't be told where a field came from, it is left out. Each tool file says the same at its top.

| Tool              | What it answers                                                                                     | Where the data comes from                                                                                                   | Left out for TMDB                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `get_library`     | Titles by id: type, status (downloaded, wanted, missing), monitored, and language status            | ArrHub's own state; the preference the user set; the verdicts of ArrHub's checks of the files; an anime's name from AniList | Every film and series name, year, overview, image, rating, original language, alternative title, episode count, folder name |
| `search_releases` | Runs an interactive search: the ranked shortlist with verdicts, the pick and its reason, rejections | Release names, indexer names and numbers, the search's scores and reasons, the language verdicts                            | Any title field, the parsed release's names, details links, info hashes                                                     |
| `explain_release` | Every signal behind one release of a search: its parsed language words, each stage's finding, score | The same search: release name, indexer data, torrent file list, ArrHub's judging                                            | The same as `search_releases`                                                                                               |
| `get_queue`       | Downloads by release name: status, progress, speed, and the import and language check once done     | The download client, the release name, ArrHub's import result and check                                                     | `titleName`, which is TMDB's; the title's name is also taken out of errors. Files are counted, never listed                 |

Two choices to know about:

- **Anime names only.** Anime are only ever looked up at AniList (imports from Sonarr skip them), so an anime with an AniList id has its name from AniList, and `get_library` sends it as `name` with `nameFrom: "anilist"`. Films and series have no name in the answer: the model asks the user, or works from release names.
- **No folder names.** ArrHub, like Radarr and Sonarr, names a title's folder after its TMDB name, so a folder name can't be told apart from TMDB data.

`explain_release` shows the verdict that is stored. It takes `fileList: true`, but no route yet runs the file list stage on demand, so it says so in `notes` and answers with what is stored.

## The discovery tools

Two tools find titles to add. Neither has a watch history to go on: they work from the user's own words. Each answers compact JSON, and each title is owned (downloaded), wanted (in the library, not downloaded) or new, from ArrHub's library by matching ids, with the ArrHub `titleId` when it is in the library.

| Tool             | Takes                                                                                                                                                 | Answers                                                                                                                               | Where the data comes from                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `find_title`     | `query` (the user's words), `year`, `mediaType` (any of film, series, anime), `limit`                                                                 | `anime`: AniList id, name, year, format, state. `candidates`: a handle, type and state for each film or series, with no name. `notes` | AniList; the server's TMDB search, as handles only; ArrHub's library |
| `suggest_titles` | `prompt` (the user's words), `mediaType`, and the filters: `like`, `search`, `genres`, `tags`, `formats`, years, `season`, `sort`, `onlyNew`, `limit` | `items`: AniList id, name, year, format, genres, state. `like`: the anime it took `like` to be. `note`                                | AniList; ArrHub's library                                            |

- **Films and series have no names here.** `find_title` passes the user's words to the server's TMDB-backed search, which answers handles (see above). The model asks the person which one they mean, as the app shows them the names, and passes the handle to `add_title`.
- **Suggestions are anime only.** Suggesting films or series would mean sending the model TMDB's names, so `suggest_titles` doesn't: for film or series it answers no items and a note saying it can't, and it never calls the TMDB search. `like` takes the first AniList match for the name and AniList's users' recommendations for it, filtered by format, genre and year on the server, since AniList can't filter recommendations.
- Both reach AniList through `GET /api/discover/anime`, which browses with the AniList provider's `browse` (`packages/metadata-anilist`).

## The write tools

Three tools change things. Each asks the person through MCP elicitation before it changes anything, and a decline, a cancel or `confirm: false` changes nothing. A client that can't be asked, such as a 2025 client over stateless HTTP, gets an error and nothing changes. Refusals, such as the cap or a failed VPN check, are short error answers the model can read; they are not thrown.

| Tool           | Takes                                                                                                                                                                  | Answers                                                                                 | Where the data comes from                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `add_title`    | `mediaType`, `ids` (TMDB, TVDB, IMDb, AniList) or a film or series `candidate` handle, `asked` (the user's words), `qualityProfile`, `languagePreference`, `searchNow` | The ArrHub title id, type, status, profile name and preference; an anime's AniList name | The user's words and ids, the user's settings, ArrHub's ids, AniList                             |
| `grab_release` | `searchId`, `releaseId` from `search_releases`                                                                                                                         | The grab id and status, the release name, whether it asked, grabs left today            | Release names, indexer names and numbers, the stored language verdict, ArrHub's ids and settings |
| `report_wrong` | `downloadId` from `get_queue`                                                                                                                                          | What it did, by ids and release name                                                    | The torrent's name, the download client's status, ArrHub's ids                                   |

### add_title and TMDB

Adding a film or series needs a metadata id, usually TMDB's. The model passes ids the user gave it, or that a tool answered with ids only, or a candidate handle from `find_title`, and what the user called the title in `asked`. For a handle, the tool asks the server for its ids and adds with them; the confirmation names the handle, not the ids, and an expired handle is refused with a word to look the title up again. The server looks the id up, but none of what it finds comes back: the confirmation is built from `asked`, the ids as given, and the profile and preference, which are the user's own settings. The confirmation goes to the client, which may be the model's host, so it is treated as something the model sees. The answer names the title by its ArrHub id, and an anime by its AniList name. The server's refusals can name the title, so the tool puts them in its own words. It always asks: "grab when confident" is about grabs.

### grab_release and its guard rails

It goes through `POST /api/grabs`, the user's grab path, which runs the VPN check. That path doesn't run the language gate, since a person has seen the verdict, so the tool stands in for it with what the search stored (`src/guards/language.ts`):

1. **Language gate.** A release the search's gate rejected, one whose verdict is surely the wrong language (no match, at or above the language settings' confidence threshold), or one on the blocklist, is refused.
2. **Daily cap.** The `dailyGrabCap` MCP setting (`PATCH /api/ai/mcp`, 10 until changed, 0 for none) caps grabs a day (`src/guards/grab-cap.ts`). The count is kept in memory, per server calendar day, so a restart starts it again. It is per MCP token, and there is only ever one, so it is one count for all of MCP. It is checked before asking and again after the answer.
3. **Confirmation.** It asks, unless "grab when confident" (`autoGrab: when_confident` in the AI settings) is on and the release meets the profile, fully matches the language preference, and its verdict is at or above the threshold.
4. **VPN check.** The grab route's own; a failure is answered as an error.

The model only ever sees ids and release names: the grab route keeps the torrent's address, and the answer has no info hash, indexer link, key or anything of qBittorrent's. Errors have links, keys and paths taken out.

### report_wrong

It reports a finished download (seeding, waiting for import, or imported) as the wrong language. When the post-download check already flagged it in Needs attention, it takes that item's "search again", which is the failure handler's `failRelease`: the torrent and its data go, the release is blocklisted as the wrong language, and V2 searches again. Otherwise it removes the download from the queue with "blocklist" and "search again", which blocklists with the reason `manual`. Imported library files stay either way. V2's search again is its own automatic search, so its grab doesn't count towards the model's cap.
