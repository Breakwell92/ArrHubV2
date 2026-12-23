# ArrHub V2

One self-hosted service that does the jobs of Radarr, Sonarr and Prowlarr, with a language engine that picks the right dub, an MCP server for a local AI model, and a mobile-first web UI.

- Plan: https://claude.ai/artifact/5eGtw7LVaEch5pgB5JeM7a
- Tickets: https://linear.app/db-digital/project/arrhub-v2-91e101c8e206

Production is a headless Linux server. Development is on Windows. Code, scripts and tests must work on both.

## Commands

The repo pins Node 22 and pnpm. With any pnpm on your PATH, pnpm downloads the pinned versions itself. Without one, put `npx pnpm@12.30.1` in place of `pnpm`.

| Command                                     | What it does                                  |
| ------------------------------------------- | --------------------------------------------- |
| `pnpm install`                              | Install everything, including Node 22         |
| `pnpm dev`                                  | Run the server and web UI together            |
| `pnpm test`                                 | Run every test                                |
| `pnpm --filter parser test`                 | Run one package's tests                       |
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | The other checks CI runs                      |
| `pnpm format`                               | Fix formatting, which `pnpm lint` also checks |

`test`, `typecheck` and `dev` read other packages from source, so they need no build first. For every pull request, CI runs build, typecheck and test on Linux and Windows, and lint on Linux.

## Package map

| Folder                          | Area                                                                    |
| ------------------------------- | ----------------------------------------------------------------------- |
| `packages/contracts`            | Domain types, plugin interfaces, zod API schemas, OpenAPI, mock server  |
| `packages/db`                   | Drizzle schema, migrations and repositories                             |
| `apps/server`                   | Fastify host, config, jobs, events, module registry, REST routes        |
| `packages/parser`               | Release name parsing                                                    |
| `packages/indexers`             | Torznab, Cardigann-style definitions, FlareSolverr, indexer manager     |
| `packages/download-qbittorrent` | qBittorrent download client                                             |
| `packages/metadata-*`           | Metadata providers: TMDB, TVDB, AniList                                 |
| `packages/media-*`              | Media modules: film, series, anime (except `media-files`)               |
| `packages/search`               | Filters, scoring, shortlist, search and grab orchestration              |
| `packages/importer`             | Download monitor and file import                                        |
| `packages/language`             | Language engine: the five stages, verdicts, reputation                  |
| `packages/ai`                   | OpenAI-compatible client, fallback, AI pick                             |
| `packages/mcp`                  | MCP server and tools                                                    |
| `packages/access`               | Device tokens, QR pairing, remote access                                |
| `packages/media-files`          | Streaming, download to device, ffmpeg copies                            |
| `packages/migrate-arr`          | Read-only import from Radarr, Sonarr and Prowlarr                       |
| `apps/web`                      | Web UI: Vue 3 with `<script setup>`, shadcn-vue. No JSX, no Options API |
| `apps/desktop`                  | Electron installer and window onto the web UI                           |
| `tools`                         | The package boundary lint rule and workspace checks                     |

## Working rules

Several agents work here at once. These rules keep them apart.

- **One ticket, one package.** Change only the folders on the ticket's "Owns" line.
- **Pick unblocked tickets.** A ticket is ready when every blocker is Done.
- **Contracts first.** Shared types and interfaces live in `packages/contracts`, and stored data in `packages/db`. If one must change, raise it on the Contract ticket that owns it or open a new Contract ticket. Don't change it inside a feature ticket.
- **Package boundaries.** Import another package by name, through its `exports`, and only when your `package.json` declares it (`"@arrhub/db": "workspace:*"`). Never import its `src` or `dist`, or a relative path out of your package. `pnpm lint` enforces this.
- **Database changes.** A ticket that needs new columns adds its own timestamped migration in `packages/db/migrations`, plus repository methods for its own tables, and touches nothing else in `packages/db`. Never edit a migration that is already on `main`.
- **Branches.** Use the branch name Linear gives the ticket, such as `dpbreakwell/dev-305-scaffold-the-monorepo`. Don't push to `main`. Open a pull request.
- **Tests.** Every pull request tests what it changes. Put `name.test.ts` next to `name.ts`.

Never touch the production Radarr, Sonarr, Prowlarr or qBittorrent. Imports from them are read-only.

TMDB data is for showing titles in the app and nothing else. Never send any of it to a model: not to the AI pick, the AI judge, the chat, or any MCP tool's output. That covers search results, Discover lists, overviews, images, ratings, cast and alternative titles, and anything stored from them. AI and MCP inputs are built from release names, indexer data, file lists, the user's own words and settings, and non-TMDB sources such as AniList. TMDB's API terms forbid AI use, and Dan decided this on 20 Dec 2026. IGDB data gets exactly the same treatment: the Twitch Developer Services Agreement that covers its API forbids sharing its data with any third party (section VI.C), so a game's IGDB name, summary, cover, platforms and release dates never reach a model either (Dan, 22 Dec 2026). MusicBrainz's core data is CC0 and may go to a model; Cover Art Archive images may not. MCP tools declare their `sources`, the tool loader refuses `tmdb` and `igdb`, and answers with TMDB fields are held back; see `packages/mcp/README.md`. The check catches slips, so building answers from allowed sources is still each tool's job.

## Conventions

- Packages are ES modules. Relative imports in `packages/*`, `apps/server` and `apps/desktop` end in `.js`.
- TypeScript stays on 6.0 until typescript-eslint supports 7.
- A package that needs its own test setup, such as jsdom, adds a `vitest.config.ts`, named after the package.
- `docs/local-model-lessons.md` holds review lessons for the local coding model, which OpenCode loads through `opencode.json`. After reviewing its work, add what it should do differently.
- Tickets labelled "In-app report" come from the Feedback screen. `docs/in-app-reports.md` says how to work on them.
- Agent skills in `.claude/skills` come from `skills-lock.json`. Update them with `npx skills update -p`, not by hand.
- The licence is GPL-3.0 because parser rules are ported from Radarr and Sonarr. Name the source file when you port one.
