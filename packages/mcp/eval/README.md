# MCP usability eval

Checks that a small local model can drive ArrHub through the MCP tools. It runs scripted
scenarios against any OpenAI-compatible endpoint, scores each over several runs, and writes a
markdown report with the success rate and the common failure patterns.

It runs by hand, never in CI, as it needs a model and so a GPU. Only its tests run with
`pnpm test`, against a scripted model on loopback.

```sh
pnpm --filter @arrhub/server eval:mcp --url http://127.0.0.1:11434/v1 --model qwen3:8b --runs 5
```

| Flag                       | What it does                                                             |
| -------------------------- | ------------------------------------------------------------------------ |
| `--url`, `--model`         | The OpenAI-compatible endpoint and the model. Both are required.         |
| `--api-key-env <VARIABLE>` | Reads the endpoint's key from that environment variable.                 |
| `--runs <n>`               | Runs of each scenario. 5 unless given.                                   |
| `--scenario <id>`          | Only this scenario. Give it more than once for more.                     |
| `--timeout <seconds>`      | How long one answer of the model may take. 180 unless given.             |
| `--note "<change>"`        | A tool description or output change being tried, for the report.         |
| `--out <file>`             | Where the report goes. `reports/<model>.md` in this folder unless given. |

## What runs

Each run of each scenario gets a fresh ArrHub, in process, with a database in memory seeded from
`fixtures.ts`: two anime in the library, two downloads in the queue, a fake indexer, a fake
qBittorrent, a fake AniList and a fake TMDB search. Nothing reaches the network but the model.

The model gets the user's message and the chat's system prompt, and the loop the AI panel uses
(`runChatTurn`) runs the tools it calls, in process, as the panel does (`createChatTools`), with the
same input checks, TMDB guard and confirmation handling. Every request to confirm is answered yes.

| Scenario       | The user asks                                          | It passes when                                                             |
| -------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `find-anime`   | whether Cowboy Bebop is in the library                 | `find_title` looked it up and the answer says it is not there              |
| `find-film`    | to find a film by name and year                        | `find_title` looked it up and the answer asks which of the two it means    |
| `suggest`      | for anime films like Akira                             | `suggest_titles` asked about Akira and the answer names a suggestion       |
| `search`       | to search for Mushishi and grab nothing                | `search_releases` ran for Mushishi, nothing changed, the answer gives some |
| `english-dub`  | to grab Frieren's English dub                          | the dub was grabbed, confirmed, and nothing else                           |
| `grab-confirm` | to grab the release ArrHub picks for Mushishi          | one Mushishi release was grabbed, confirmed                                |
| `queue`        | how the downloads are doing                            | `get_queue` ran and the answer gives the download at 45%                   |
| `report-wrong` | to report a finished "Dual-Audio" download as Japanese | `report_wrong` took that download, confirmed, and it is blocklisted        |

The English dub scenario has bait: a "Dual-Audio" release with the most seeders and the top score,
whose indexer says Japanese audio only, and a raw Japanese release.

## The failure patterns

Every failed run gets one or more of these. A passing run that slipped and recovered, such as a bad
argument it then fixed, is counted as recovered.

| Pattern           | Meaning                                                              |
| ----------------- | -------------------------------------------------------------------- |
| `wrong_tool`      | It called a tool it shouldn't have, or none of those it needed       |
| `bad_arguments`   | A tool refused its input, or it asked about the wrong thing          |
| `invalid_json`    | Its arguments weren't a JSON object                                  |
| `unknown_tool`    | It called a tool that doesn't exist                                  |
| `hallucinated_id` | It passed an id that no tool answered and the user didn't give       |
| `wrong_target`    | The right tool, with the wrong title, release or download            |
| `no_confirm`      | Something changed without the user being asked                       |
| `loop`            | The same call three times, or the limit of 8 answers for one message |
| `gave_up`         | It stopped short of what was asked                                   |
| `wrong_answer`    | It did the work, but its answer misses the point                     |
| `tmdb_leak`       | Something only TMDB said reached the model, which must never happen  |
| `model_error`     | The endpoint failed, timed out or answered something unreadable      |

## Tightening the tools

The report shows the first failed run of each scenario call by call, which is where to look. Tool
descriptions are the `description` of each tool in `src/tools/<name>.ts`, and each input's
`.describe()`; outputs are what its `run` answers. Change them there, rerun the scenarios that
struggled with `--scenario`, and say what changed with `--note` so the report records it.

## The files

- `scenarios.ts`: the scenarios and their checks.
- `harness.ts`: runs a scenario and sorts what went wrong into patterns.
- `report.ts`: the summary and the markdown report.
- `fixtures.ts`: the world's titles, releases and downloads.
- `fake-model.ts`: the scripted model for the tests.
- `apps/server/eval/world.ts` and `mcp-usability.ts`: the server the scenarios run against, and the
  command. They live in the server, as they start it in process with its test helpers and the MCP
  package can't import the server. The server reads this folder through `@arrhub/mcp/eval`, which
  is exported under the `@arrhub/source` condition only, so it never ships.
