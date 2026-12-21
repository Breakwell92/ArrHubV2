import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkTool } from './load.js';
import { checkOutput, findOutputProblem } from './output.js';
import { defineTool, errorReply, jsonReply } from './tool.js';
import type { ToolSource } from './tool.js';

const handle = z.strictObject({
  handle: z.string(),
  type: z.enum(['film', 'series']),
  state: z.enum(['owned', 'wanted', 'new']),
  titleId: z.string().optional(),
});
const sound = z.strictObject({
  candidates: z.array(handle),
  anime: z.array(z.strictObject({ anilistId: z.string(), name: z.string() })),
  notes: z.array(z.string()).default([]),
});

describe('findOutputProblem', () => {
  it('passes a closed shape with handles and nothing beside them', () => {
    expect(findOutputProblem(sound)).toBeUndefined();
  });

  it('refuses an open object, anything beside a handle, and fields TMDB could fill', () => {
    expect(findOutputProblem(z.object({ a: z.string() }))).toBe('(answer) is not a strict object');
    expect(
      findOutputProblem(z.strictObject({ list: z.array(handle.extend({ year: z.number() })) })),
    ).toBe('(answer).list[].year is beside a candidate handle');
    expect(findOutputProblem(z.strictObject({ overview: z.string() }))).toBe(
      '(answer).overview is a field TMDB could fill',
    );
    expect(findOutputProblem(z.strictObject({ a: z.strictObject({ Title: z.string() }) }))).toBe(
      '(answer).a.Title is a field TMDB could fill',
    );
    expect(findOutputProblem(z.strictObject({ ids: z.strictObject({ x: z.string() }) }))).toBe(
      '(answer).ids is a field TMDB could fill',
    );
    expect(
      findOutputProblem(
        z.strictObject({ u: z.union([z.string(), z.strictObject({ tmdbId: z.string() })]) }),
      ),
    ).toBe('(answer).u.tmdbId is a field TMDB could fill');
  });

  it("refuses what it can't look inside", () => {
    expect(findOutputProblem(z.strictObject({ any: z.record(z.string(), z.string()) }))).toBe(
      "(answer).any is a record, which can't be checked",
    );
    expect(findOutputProblem(z.strictObject({ any: z.unknown() }))).toMatch(/can't be checked/);
  });
});

describe('checkOutput', () => {
  const answer = {
    candidates: [{ handle: 'cand_x', type: 'film', state: 'new' }],
    anime: [],
    notes: [],
  };

  it('passes an answer that is exactly the shape, as JSON and structured content', () => {
    expect(checkOutput(sound, jsonReply(answer))).toBeUndefined();
    expect(checkOutput(sound, errorReply('The film search failed.'))).toBeUndefined();
  });

  it('refuses extra fields, other text, and an answer without structured content', () => {
    const extra = { ...answer, candidates: [{ ...answer.candidates[0], title: 'Heat' }] };
    expect(checkOutput(sound, jsonReply(extra))).toBe('the answer does not fit the output shape');
    const withText = jsonReply(answer);
    withText.content.push({ type: 'text', text: 'Heat (1995)' });
    expect(checkOutput(sound, withText)).toBe('the answer has text beside its structured content');
    const otherText = { ...jsonReply(answer), content: [{ type: 'text', text: 'Heat' }] };
    expect(checkOutput(sound, otherText)).toBe('the answer has text beside its structured content');
    expect(checkOutput(sound, { content: [{ type: 'text', text: '{}' }] })).toBe(
      'the answer has no structured content',
    );
    // A default the tool left out would change the JSON, so the answer must be complete.
    const short = { candidates: answer.candidates, anime: answer.anime };
    expect(checkOutput(sound, jsonReply(short))).toBe('the answer is not exactly its output shape');
  });
});

describe('tmdb-handles in checkTool', () => {
  const tool = (sources: readonly string[], output?: z.ZodType) =>
    defineTool({
      name: 'find_x',
      description: 'x',
      sources: sources as ToolSource[],
      ...(output && { output }),
      run: () => jsonReply({}),
    });

  it('needs a sound output shape', () => {
    expect(() => {
      checkTool(tool(['user', 'tmdb-handles'], sound));
    }).not.toThrow();
    expect(() => {
      checkTool(tool(['user', 'tmdb-handles']));
    }).toThrow(/must declare its output/);
    expect(() => {
      checkTool(tool(['tmdb-handles'], z.strictObject({ title: z.string() })));
    }).toThrow(/output is unsafe: \(answer\)\.title is a field TMDB could fill/);
  });

  it('never lets tmdb itself through', () => {
    expect(() => {
      checkTool(tool(['tmdb', 'tmdb-handles'], sound));
    }).toThrow(/uses tmdb, which no tool may use/);
  });
});
