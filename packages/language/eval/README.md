# Language engine accuracy

Measures the language engine on the golden release cases in `fixtures/releases` whose listing
settles the languages (`language.actual`). CI runs it on every pull request that touches the engine,
the parser or the golden set, posts the table on the pull request, and fails when English-audio
precision over all cases drops more than 2 points below `baseline.json`.

```sh
pnpm --filter @arrhub/language eval            # compare with baseline.json
pnpm --filter @arrhub/language eval --update   # write baseline.json from this run
pnpm --filter @arrhub/language eval --out some/report.md
```

The table goes to stdout and to `eval/report.md` (or `--out`). The script exits with 1 when the
check fails, and 2 when it can't run or there is no baseline.

## What runs

`harness.ts` runs the real `LanguagePipeline` with stages 1 to 3, as it would run before a grab:

1. **Release name**: the golden name, parsed by `@arrhub/parser`.
2. **Indexer metadata**: a fake indexer serves the golden listing's category and description.
3. **File list**: a fake download client serves the golden file list.
4. **AI judge**: replays `recorded-verdicts.json`. No model is called.

As in production, a stage runs only while the stages before it are unsure, so stage 4 is asked
about the hard cases only. A case it is asked about with no recorded verdict gets nothing from it.

## What it reports

For each verdict it asks two questions, over all cases and over anime:

- **Has English audio**: the verdict names English audio.
- **Subtitles only**: English subtitles and no English audio, the fallback for
  `english_preferred`. The verdict must name some audio, none of it English.

A case counts only where its label settles the question. Where the listing names only some of the
audio (`partial`) and no English, whether there is English audio is unknown. No verdict counts as
saying no. Precision is right yeses over all yeses, recall right yeses over all real yeses.

## Changing the baseline

When a change makes the numbers better, or makes them worse on purpose, run with `--update` and
commit `baseline.json` with the change, saying why in the pull request.

## Recording stage 4

`recorded-verdicts.json` holds what the AI judge said, by golden case id, with the model and prompt
version. It is empty for now, so stage 4 says nothing and the numbers are those of stages 1 to 3.

To record, run against a local model by hand, never in CI. It calls the model for each case the
pipeline asks the judge about, replaces the file, then reports as usual:

```sh
pnpm --filter @arrhub/language eval --record --url http://127.0.0.1:11434/v1 --model arrhub-coder
```

Only release names, their parsed tokens, listing descriptions and file names reach the model, as
in `AiJudgeStage`. Record again when `promptVersion` in `src/stages/ai/prompt.ts` changes; the
report says when the two differ. Then update the baseline, as the numbers will move.
`src/stages/ai/ai-stage.measure.test.ts` measures the judge on its own against the same model.

## Why a `tsx` script

The script lives outside `src` so that it can import `@arrhub/parser`, which is only a
devDependency: the package boundary rule lets code outside `src` import devDependencies, but not
shipped code. `tsconfig.json` includes `eval`, so `typecheck` and the typed lint rules cover it,
and the build, which compiles `src` only, leaves it out. It runs with `tsx --conditions=@arrhub/source`
like `packages/db`'s seed script, so it reads other packages from source with no build first, takes
flags and sets its exit code. Its tests run with the package's other tests through `vitest.config.ts`.
