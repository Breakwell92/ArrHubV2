// Can a small local model drive ArrHub through the MCP tools? Runs the scenarios of
// packages/mcp/eval against an OpenAI-compatible endpoint and writes a markdown report. By hand
// only, never in CI: it needs a model, and so a GPU. See packages/mcp/eval/README.md.
//
//   pnpm --filter @arrhub/server eval:mcp --url http://127.0.0.1:11434/v1 --model qwen3:8b --runs 5
//
// It lives here, not in packages/mcp, because it starts the whole server in process with its
// test helpers, and the MCP package can't import the server.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chatSystemPrompt, HttpAiClient } from '@arrhub/ai';
import {
  parseEvalArgs,
  renderReport,
  runEval,
  scenarios,
  summarise,
  usage,
} from '@arrhub/mcp/eval';
import type { EvalArgs } from '@arrhub/mcp/eval';
import { startServerWorld } from './world.js';

const reportsDir = join(import.meta.dirname, '../../../packages/mcp/eval/reports');

/** The endpoint without a user or password, for the report. */
const shownUrl = (url: string) => {
  const parsed = new URL(url);
  parsed.username = '';
  parsed.password = '';
  return parsed.toString();
};

const slug = (text: string) => text.replaceAll(/[^A-Za-z0-9._-]+/g, '-');

const main = async (): Promise<number> => {
  let args: EvalArgs;
  try {
    // pnpm may pass a bare `--` through.
    args = parseEvalArgs(
      process.argv.slice(2).filter((arg) => arg !== '--'),
      scenarios,
    );
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${usage}`);
    return 2;
  }
  const apiKey = args.apiKeyEnv === undefined ? undefined : process.env[args.apiKeyEnv];
  if (args.apiKeyEnv !== undefined && !apiKey) {
    console.error(`The environment variable ${args.apiKeyEnv} is empty.`);
    return 2;
  }
  const model = new HttpAiClient(
    {
      local: { protocol: 'openai', baseUrl: args.url, model: args.model, apiKey },
      fallback: 'none',
      timeoutSeconds: args.timeoutSeconds,
    },
    // A slow answer shouldn't make the next runs skip the model.
    { localPauseMs: 0 },
  );
  const chosen = scenarios.filter(({ id }) => args.only.length === 0 || args.only.includes(id));
  console.log(
    `${String(chosen.length)} scenarios × ${String(args.runs)} runs against ${args.model}`,
  );
  const results = await runEval(chosen, args.runs, {
    model,
    system: chatSystemPrompt,
    openWorld: () => startServerWorld(),
    onRun: ({ scenario, result }) => {
      const why = result.failures.map(({ pattern, detail }) => `${pattern}: ${detail}`).join('; ');
      console.log(
        `${result.passed ? 'pass' : 'FAIL'} ${scenario.id} #${String(result.record.run)} ` +
          `(${(result.record.ms / 1000).toFixed(1)} s)${why ? ` ${why}` : ''}`,
      );
    },
  });
  const summary = summarise(chosen, results);
  const report = renderReport(summary, results, {
    model: args.model,
    url: shownUrl(args.url),
    runs: args.runs,
    date: new Date().toISOString(),
    toolChanges: args.notes,
  });
  const out = args.out ?? join(reportsDir, `${slug(args.model)}.md`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, report);
  console.log(
    `\n${String(summary.passed)} of ${String(summary.runs)} runs passed. The report is in ${out}`,
  );
  return 0;
};

process.exitCode = await main();
