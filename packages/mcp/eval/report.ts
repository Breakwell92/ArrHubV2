import type { FailurePattern, RunResult, Scenario } from './types.js';

export interface ScenarioSummary {
  scenario: Scenario;
  runs: number;
  passed: number;
  /** Median milliseconds a run took. */
  medianMs: number;
  /** Failed runs each pattern appeared in. */
  patterns: Partial<Record<FailurePattern, number>>;
}

export interface EvalSummary {
  runs: number;
  passed: number;
  scenarios: ScenarioSummary[];
  /** Over all scenarios: failed runs a pattern appeared in, and runs that recovered from it. */
  patterns: { pattern: FailurePattern; failed: number; recovered: number; scenarios: string[] }[];
}

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) / 2)] ?? 0);
};

const unique = <T>(items: T[]) => [...new Set(items)];

export const summarise = (
  scenarios: readonly Scenario[],
  results: readonly RunResult[],
): EvalSummary => {
  const summaries = scenarios.flatMap((scenario): ScenarioSummary[] => {
    const mine = results.filter(({ record }) => record.scenario === scenario.id);
    if (mine.length === 0) return [];
    const patterns: Partial<Record<FailurePattern, number>> = {};
    for (const result of mine) {
      for (const pattern of unique(result.failures.map((finding) => finding.pattern))) {
        patterns[pattern] = (patterns[pattern] ?? 0) + 1;
      }
    }
    return [
      {
        scenario,
        runs: mine.length,
        passed: mine.filter(({ passed }) => passed).length,
        medianMs: median(mine.map(({ record }) => record.ms)),
        patterns,
      },
    ];
  });
  const byPattern = new Map<FailurePattern, EvalSummary['patterns'][number]>();
  const entry = (pattern: FailurePattern) => {
    const found = byPattern.get(pattern) ?? { pattern, failed: 0, recovered: 0, scenarios: [] };
    byPattern.set(pattern, found);
    return found;
  };
  for (const result of results) {
    for (const pattern of unique(result.failures.map((finding) => finding.pattern))) {
      const found = entry(pattern);
      found.failed += 1;
      found.scenarios = unique([...found.scenarios, result.record.scenario]);
    }
    for (const pattern of unique(result.recovered.map((finding) => finding.pattern))) {
      const found = entry(pattern);
      found.recovered += 1;
      found.scenarios = unique([...found.scenarios, result.record.scenario]);
    }
  }
  return {
    runs: results.length,
    passed: results.filter(({ passed }) => passed).length,
    scenarios: summaries,
    patterns: [...byPattern.values()].toSorted(
      (a, b) => b.failed - a.failed || b.recovered - a.recovered,
    ),
  };
};

const percent = (part: number, whole: number) =>
  whole === 0 ? '-' : `${String(Math.round((part / whole) * 100))}%`;

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}… (${String(text.length - max)} more)`;

export interface ReportOptions {
  model: string;
  /** The endpoint, without a key. */
  url: string;
  runs: number;
  date: string;
  /** Changes to tool descriptions or outputs made for this run, one line each. */
  toolChanges?: string[];
}

/** The markdown report: success rates, the failure patterns, and an example of each failure. */
export const renderReport = (
  summary: EvalSummary,
  results: readonly RunResult[],
  { model, url, runs, date, toolChanges = [] }: ReportOptions,
): string => {
  const lines: string[] = [
    `# MCP usability: ${model}`,
    '',
    `- **Endpoint:** ${url}`,
    `- **Model:** ${model}`,
    `- **Date:** ${date}`,
    `- **Runs per scenario:** ${String(runs)}`,
    `- **Success:** ${String(summary.passed)} of ${String(summary.runs)} runs (${percent(summary.passed, summary.runs)})`,
    '',
    '## Scenarios',
    '',
    '| Scenario | Passed | Rate | Median time | Failures |',
    '| --- | --- | --- | --- | --- |',
    ...summary.scenarios.map(({ scenario, runs: count, passed, medianMs, patterns }) => {
      const failures = Object.entries(patterns)
        .toSorted(([, a], [, b]) => b - a)
        .map(([pattern, times]) => `${pattern} ×${String(times)}`)
        .join(', ');
      return `| ${scenario.name} (\`${scenario.id}\`) | ${String(passed)}/${String(count)} | ${percent(passed, count)} | ${(medianMs / 1000).toFixed(1)} s | ${failures || '-'} |`;
    }),
    '',
    '## Failure patterns',
    '',
  ];
  if (summary.patterns.length === 0) {
    lines.push('None.', '');
  } else {
    lines.push(
      'Failed counts the failed runs a pattern appeared in. Recovered counts passing runs that slipped this way and then got it right.',
      '',
      '| Pattern | Failed runs | Recovered runs | Scenarios |',
      '| --- | --- | --- | --- |',
      ...summary.patterns.map(
        ({ pattern, failed, recovered, scenarios }) =>
          `| ${pattern} | ${String(failed)} | ${String(recovered)} | ${scenarios.join(', ')} |`,
      ),
      '',
    );
  }
  lines.push('## Tool descriptions and outputs', '');
  if (toolChanges.length === 0) lines.push('No tool was changed for this run.', '');
  else lines.push(...toolChanges.map((change) => `- ${change}`), '');

  const failed = results.filter(({ passed }) => !passed);
  if (failed.length > 0) lines.push('## Failed runs', '');
  for (const { scenario } of summary.scenarios) {
    const mine = failed.filter(({ record }) => record.scenario === scenario.id);
    if (mine.length === 0) continue;
    lines.push(`### ${scenario.name}`, '', `> ${scenario.message}`, '');
    for (const { record, failures } of mine) {
      lines.push(
        `- **Run ${String(record.run)}** (${record.done}): ${failures.map(({ pattern, detail }) => `${pattern}: ${cell(detail)}`).join('; ')}`,
      );
    }
    // The first failed run in full, as the best guide to what to tighten.
    const [first] = mine;
    if (first) {
      lines.push('', `Run ${String(first.record.run)}, call by call:`, '', '```text');
      for (const call of first.record.calls) {
        const input = call.invalidInput ?? JSON.stringify(call.input);
        lines.push(
          `→ ${call.name} ${clip(input, 300)}`,
          ...call.confirms.map((message) => `  asked: ${clip(message, 200)}`),
          `← ${call.isError ? '(error) ' : ''}${clip(call.result.replaceAll('\n', ' '), 400)}`,
        );
      }
      lines.push(`answer: ${clip(first.record.answer.replaceAll('\n', ' '), 600) || '(none)'}`);
      if (first.record.error) lines.push(`error: ${first.record.error}`);
      lines.push('```', '');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
};
