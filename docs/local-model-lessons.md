# Lessons for the local coding model

OpenCode loads this file at the start of every task, along with `CLAUDE.md`. If the two disagree, `CLAUDE.md` wins.

Each rule comes from a real review. The reviewer adds to this file after each ticket. Keep rules general and short, merge similar ones, and remove any that stop being useful.

## Scope

- **Build only what the ticket lists.** If something else seems useful, name it in your final summary instead. It often belongs to another ticket.
- **Don't add validation rules the ticket doesn't ask for**, unless the data would be impossible without them. An invented rule rejects real data later.

## Design

- **Keep TMDB data away from every model.** Nothing from TMDB goes into an AI prompt or an MCP tool's answer. See `CLAUDE.md`.
- **Store each fact once.** Don't keep `episode` next to `episodes`, or copy fields from a nested object to its parent. Two copies can disagree.
- **Use the specific type everywhere it applies.** If there is a `LanguageCode`, no language field is a plain string. If there is a `ShortlistId`, no shortlist id is a plain uuid.
- **Brand ids, not ordinary values.** Other packages must be able to write `mediaType: 'film'`.
- **Check every case the type has to serve.** A quality that requires a resolution can't describe music.
- **Name a function for exactly what it checks.**

## Facts

- **Don't guess facts about the outside world**, such as hash lengths, platform names, API fields or file formats. Check the repository or the ticket. If neither says, flag it in your summary as unverified.
- Torrent info hashes are 40 hex characters (v1) or 64 (v2).
- Text and links from indexers are untrusted. Accept only http and https for links that the web UI shows.

## Tests

- **Test against real examples, not your own assumptions.** Use a real release name or a real 40-character hash, not a value shaped to fit your code.
- **Try to break it.** For each rule, test the nearest wrong value and the combinations that contradict each other. `S01E02-1080p` is one episode at 1080p, not a range of episodes.
- **Cover every export**, not a sample of them.
- **Assert the exact result.** `toBeTruthy()` on a parsed object proves very little.

- **Think about who else calls what you change.** Making a route do slow or network work affects every caller, including tools and other features' tests. Search for the route's callers and run their tests too.
- **Run independent slow work in parallel.** A check that can take seconds goes in the same `Promise.all` as the others, not after them.

## Before you finish

- Reread the ticket one line at a time and check that each one is done.
- Run prettier, typecheck, lint and the tests from the repository root, and report what they actually printed.
- List anything you were unsure about, so the reviewer can look there first.
