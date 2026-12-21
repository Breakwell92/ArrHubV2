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

TMDB's terms forbid AI use (see `CLAUDE.md`). No tool may put anything from TMDB in its answer: titles, overviews, images, ratings, cast, alternative titles, ids, or anything stored from them. Build answers from release names, indexer data, file lists, the user's own words and settings, and other sources such as AniList.

Two checks back this up:

- Each tool says where its answer comes from in `sources`. The loader refuses a tool with a source outside the allowed list, and `tmdb` will never be on it.
- Every answer, and every request for input, is searched for what only TMDB gives ArrHub: TMDB ids and addresses, and fields such as `overview`, `posterUrl` and `alternativeTitles`. An answer with any of them is held back, and the log says where it was.

The second check can't tell where a plain string came from, so a title name from TMDB would pass it. It catches slips. It is not permission.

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
