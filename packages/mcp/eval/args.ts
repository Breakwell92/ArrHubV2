import { parseArgs } from 'node:util';
import type { Scenario } from './types.js';

export interface EvalArgs {
  /** The OpenAI-compatible endpoint, such as `http://127.0.0.1:11434/v1`. */
  url: string;
  model: string;
  /** The name of the environment variable that holds the key, if the endpoint needs one. */
  apiKeyEnv?: string;
  runs: number;
  /** Scenario ids to run. Empty runs them all. */
  only: string[];
  /** Where the markdown report goes. */
  out?: string;
  /** How long one answer of the model may take. */
  timeoutSeconds: number;
  /** Changes to tool descriptions or outputs being tried, for the report. */
  notes: string[];
}

export const usage = `Usage: mcp-usability --url <OpenAI-compatible endpoint> --model <name>
  [--api-key-env <VARIABLE>] [--runs <n>] [--scenario <id>]... [--out <report.md>]
  [--timeout <seconds per answer>] [--note "<tool change being tried>"]...`;

const positive = (value: string | undefined, fallback: number, name: string) => {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1)
    throw new Error(`--${name} must be a whole number above 0`);
  return number;
};

/** Reads the command line. Throws with a message for the user when it is wrong. */
export const parseEvalArgs = (
  argv: readonly string[],
  scenarios: readonly Scenario[],
): EvalArgs => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      url: { type: 'string' },
      model: { type: 'string' },
      'api-key-env': { type: 'string' },
      runs: { type: 'string' },
      scenario: { type: 'string', multiple: true },
      out: { type: 'string' },
      timeout: { type: 'string' },
      note: { type: 'string', multiple: true },
    },
    strict: true,
  });
  if (values.url === undefined || values.model === undefined) {
    throw new Error('--url and --model are required');
  }
  const url = new URL(values.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('--url must be http or https');
  const only = values.scenario ?? [];
  const known = new Set(scenarios.map(({ id }) => id));
  const unknown = only.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`No scenario ${unknown.join(', ')}. There are: ${[...known].join(', ')}`);
  }
  return {
    url: values.url,
    model: values.model,
    ...(values['api-key-env'] !== undefined && { apiKeyEnv: values['api-key-env'] }),
    runs: positive(values.runs, 5, 'runs'),
    only,
    ...(values.out !== undefined && { out: values.out }),
    timeoutSeconds: positive(values.timeout, 180, 'timeout'),
    notes: values.note ?? [],
  };
};
