# Changelog

All notable changes to `@arrhub/contracts` are documented here.

## [Unreleased]

- Initial contract surface: core domain types in `src/domain/**`, exported
  from `src/index.ts`.
- Only ids are branded; enums and primitives are plain values, so other
  packages can write e.g. `mediaType: 'film'`. `LanguageCode` keeps its brand.
- `InfoHash` accepts exactly 40 or exactly 64 hex characters; `Hash` stays
  64-only for stored device token hashes.
- `Title` carries the runtime and original language, and `ParsedRelease` an air
  date for daily shows.
- Library files, history, indexers, download client, AI and language settings
  and reputation are here too, so the API and the database share one shape.
  Secrets never appear in them, only `has...` flags.
- The REST API in `src/api/**`: one `defineRoute` object per route, in `routes`, which the server,
  client, mock and `openapi.json` all derive from. The conventions for sign-in, events, lists,
  changes, secrets and errors are in the description at the top of `src/api/openapi.ts`.
- Sign-in without a header: the event stream is read with `fetch`, which can send the device token.
  `<video>` and download links use short-lived signed URLs, and posters are open. The device token
  never goes in a URL. A cookie was the other choice, but it doesn't reach a second address (LAN and
  Tailscale) and needs CSRF protection.
- `@arrhub/contracts/client`: a typed client for browsers and Node, with `subscribe` for live events.
- `@arrhub/contracts/mock`: MSW handlers with seed data and simulated events. MSW is a
  devDependency, so use the mock only in development and tests.
- `pnpm build` writes `openapi.json`. In CI it fails when the committed file is out of date, and so
  does a test.
- Plugin interfaces in `src/plugins/**` for media type modules, metadata providers,
  indexers, download clients, language stages and the AI client, with `PluginError`
  for their failures. In-memory fakes are in `@arrhub/contracts/fakes`.

## Rules

- Later changes to the shared domain model go through a Contract ticket
  (DEV-306 or a follow-up Contract ticket), not inside a feature ticket.
- Schemas are the source of truth; TypeScript types are inferred with
  `z.infer`. Do not hand-write duplicate types.
- Everything must stay JSON-serialisable: dates are ISO 8601 strings, no
  `Date`, `Map`, `Set`, `bigint`, or transforms that change the type.
- Ids are branded string types. A release id must not be usable where a
  title id is expected.
- Never store a raw device token; only a hash of it.
