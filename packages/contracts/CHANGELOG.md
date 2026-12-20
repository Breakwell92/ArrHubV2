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
