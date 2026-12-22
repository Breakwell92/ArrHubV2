# @arrhub/server

The running server: the API, background jobs, live events and the built web UI. Each feature adds itself from its own folder.

`pnpm --filter server dev` needs no configuration. It listens on `http://127.0.0.1:4848`, keeps its data in `apps/server/.data`, fills an empty library with the seed titles, and needs no token. Set `ARRHUB_ADMIN_TOKEN` to try signing in.

## Configuration

Every setting can be an environment variable or a key in a JSON file. The variable wins. The file is `config.json` in the data folder, or the one `ARRHUB_CONFIG` names.

| Variable                        | In the file             | Default                                             | What it is                                                                                                                                                                           |
| ------------------------------- | ----------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ARRHUB_DATA_DIR`               | `dataDir`               | `~/.local/share/arrhub`, or `%LOCALAPPDATA%\ArrHub` | Holds `arrhub.db`, `logs` and `cache`                                                                                                                                                |
| `ARRHUB_HOST`                   | `host`                  | `0.0.0.0`                                           | The address to listen on                                                                                                                                                             |
| `ARRHUB_PORT`                   | `port`                  | `4848`                                              | The port to listen on                                                                                                                                                                |
| `ARRHUB_FAMILY_PORT`            | `familyPort`            | None, so off                                        | A second port for people outside the home, behind a proxy with https. It always asks for sign-in, takes no admin token and has no MCP                                                |
| `ARRHUB_FAMILY_HOST`            | `familyHost`            | `127.0.0.1`                                         | The address the family port listens on                                                                                                                                               |
| `ARRHUB_MEDIA_ROOTS`            | `mediaRoots`            | None                                                | The folders media may live in. In the variable, put `:` between them on Linux and `;` on Windows                                                                                     |
| `ARRHUB_WEB_DIR`                | `webDir`                | `apps/web/dist`                                     | The built web UI. The server also starts without one                                                                                                                                 |
| `ARRHUB_LOG_LEVEL`              | `logLevel`              | `info`                                              | `trace`, `debug`, `info`, `warn` or `error`                                                                                                                                          |
| `ARRHUB_ADMIN_TOKEN`            | `adminToken`            | None                                                | Turns sign-in on at the main port, and signs in as an admin there. At least 16 characters                                                                                            |
| `ARRHUB_SECRET_<NAME>`          | `secrets.name`          | None                                                | A key for an outside service. `ARRHUB_SECRET_TMDB` is `config.secrets.tmdb`. At least 8 characters                                                                                   |
| `ARRHUB_TMDB_URL`               | `tmdbUrl`               | `https://api.themoviedb.org/3`                      | TMDB's API. Change it only to test against a fake                                                                                                                                    |
| `ARRHUB_TMDB_IMAGE_URL`         | `tmdbImageUrl`          | `https://image.tmdb.org/t/p/`                       | Where TMDB's images are. The image route fetches TMDB images from here and nowhere else                                                                                              |
| `ARRHUB_ANILIST_URL`            | `anilistUrl`            | `https://graphql.anilist.co`                        | AniList's GraphQL API. Change it only to test against a fake                                                                                                                         |
| `ARRHUB_MUSICBRAINZ_CONTACT`    | `musicbrainzContact`    | `https://github.com/Breakwell92/ArrHubV2`           | A URL or email address MusicBrainz can reach you at. It goes in the User-Agent of every request to MusicBrainz, which asks each app to name one                                      |
| `ARRHUB_OPENSUBTITLES_URL`      | `opensubtitlesUrl`      | `https://api.opensubtitles.com/api/v1`              | OpenSubtitles' REST API, for English subtitles. Change it only to test against a fake. Its key is `ARRHUB_SECRET_OPENSUBTITLES`, and subtitles are off without one                   |
| `ARRHUB_OPENSUBTITLES_USERNAME` | `opensubtitlesUsername` | None                                                | The OpenSubtitles account that downloads subtitles. Its password is `ARRHUB_SECRET_OPENSUBTITLES_PASSWORD`                                                                           |
| `ARRHUB_SPEECH_URL`             | `speechUrl`             | None, so off                                        | An OpenAI-compatible transcription server, such as a Whisper model on another PC. Names the language of untagged audio in imported files. Its key, if any, is `ARRHUB_SECRET_SPEECH` |
| `ARRHUB_SPEECH_MODEL`           | `speechModel`           | `whisper-1`                                         | The model the speech server is asked for                                                                                                                                             |
| `ARRHUB_DEFAULT_INDEXERS`       | `defaultIndexers`       | `true`                                              | `false` starts a new install with no indexers, instead of the public ones                                                                                                            |
| `ARRHUB_MCP_HOME_NETWORKS`      | `mcpHomeNetworks`       | Loopback, private LANs and Tailscale                | Where `/mcp` answers while it is limited to the home network. In the variable, put `,` between them                                                                                  |

Without `adminToken`, the server needs no sign-in: whoever can reach it can use it. That suits a server reached at home or over Tailscale. Keep it off the public internet, or set a token. At start, the server warns if it has no token and listens on an address outside loopback, the private ranges and Tailscale.

The service addresses take http as well as https, for a fake on the same computer. The TMDB key goes to whatever `tmdbUrl` names. `defaultIndexers` only matters on the first start: the public indexers are added once, to an install with none, while it is `true`.

The import reads each downloaded file's audio and subtitle languages with ffprobe, and cuts the speech sample with ffmpeg. `ARRHUB_FFPROBE` and `ARRHUB_FFMPEG` name them when they aren't on the PATH. Without ffprobe the check is skipped and imports go on. Without a speech server, untagged audio stays unknown. The sample is 30 seconds of one audio track, sent with no hint and nothing about the title.

MCP has its own token and settings, made in the web UI. See `packages/mcp/README.md`.

Backups of the database and config file, and restoring one, are in the web UI and the `arrhub-backup` command. Environment variables are not in a backup, so keep a copy of them. See `src/backup/README.md`.

A relative path in the file starts from the file's folder. Give the file and the data folder to the server's user only, because they hold secrets.

## Adding a feature

Make a folder in `src/routes` with an `index.ts`. The server finds it by itself, so no shared file changes.

```ts
import { fail } from '../../app/problem.js';
import { defineFeature } from '../../app/feature.js';

export default defineFeature(({ route, jobs, registry, events, database }) => {
  route(libraryRoutes.remove).handle(({ params }) => {
    if (!database.titles.delete(params.titleId)) fail(404, 'There is no such title');
  });

  jobs.every(15 * 60_000, {
    name: 'indexers.health',
    run: async ({ signal, log }) => {
      for (const indexer of registry.indexers.list()) await indexer.test({ signal });
      log.info('checked the indexers');
    },
  });

  registry.mediaTypes.register(createFilmModule());

  events.publish({ type: 'disk_space', disks: [] });
});
```

Features load in name order. Look up what another feature registers when a request or job needs it, not while the feature loads. `src/testing/app.ts` builds a server around a database in memory for tests.

### Routes

- The input is already checked, and a bad request is answered with a 400. The output is checked too. If it breaks the contract, the client gets a 500 and the log says where.
- Throw `ProblemError`, or call `fail`, to answer with an error. The client sees nothing of any other error.
- A route whose response isn't JSON sends it with `reply` and returns the reply.
- `request.caller` says which device is asking.
- A contract route without a handler answers 501. A path that isn't in the contract answers 404.
- For a route outside the contract, use `app`. When sign-in is on, it needs a device token unless it sets `config: { auth: 'none' }`.

### Signing in

The contract says which token a route needs. With no admin token configured, every `device` route is open and `request.caller` is the admin. `signed` and `none` routes work the same either way. A device token is stored as its SHA-256 in lower case hex, which `hashToken` in `src/auth/auth.ts` makes. `signed` routes refuse everyone until a feature calls `auth.setSignedVerifier`.

### Jobs

- `every` runs a job at an interval, and soon after a start when it is overdue. `runNow` starts one early. `once` runs a job a single time, and forgets it if the server stops first.
- A job never overlaps itself. A failure is logged, and the next run comes at its usual time.
- Pass `signal` on. The server waits 5 seconds for a job to stop. A job that was cut short runs again after the next start.
- Give a job a fixed name, not one for each title. Its last run is stored under it for good.

### Modules

`registry` holds the media modules, indexers, metadata providers, language stages, the download client and the AI client. Routes get them from there and never import them. When a module's settings change, remove it and register a new one.

### Events

`events.publish` sends an event to every open `/api/events` stream. The last 500 are kept for clients that reconnect. A client that missed more, or that was connected before a restart, is told to `resync`. `events.subscribe` listens inside the server.

## Images

Clients never call a metadata provider. A route that gives a client a provider's image address, such as a title's `posterUrl`, passes it through `imagePath` in `src/routes/images/image-address.ts` first. That returns an `/api/images/<id>` path, or undefined for an address the server won't fetch.

`/api/images/:imageId` needs no token, because `<img>` can't send one. It is not an open proxy:

- It only answers for ids that `imagePath` handed out. They are stored in the database for 6 months, and every new hand-out renews them.
- `imagePath` only takes addresses of known image hosts: TMDB's, under `tmdbImageUrl`, and AniList's over https. To add a provider's, add its host and path to `knownImages`.
- It follows no redirects, takes JPEG, PNG and WebP only, checks that the bytes are one, and refuses anything over 10 MB.

Images are kept in `cache/images` in the data folder, 500 MB at most. The ones used longest ago go first, and one older than 90 days is fetched again. Anything that goes wrong answers 404, and the log says why.

The same feature prunes expired entries from the database's `cache` table every 6 hours.

## Logs

Logs are JSON lines, on standard output and in `logs` in the data folder. A file rolls over at 10 MB, and old ones are removed.

Secrets from the configuration, tokens, signatures and key fields are taken out of every line. A URL keeps only its host, because an indexer's key can be anywhere in it. Still, don't log a secret on purpose.
