import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readJson, toJsonSchema } from './schema.js';

describe('toJsonSchema', () => {
  it('closes every object and drops limits that structured output refuses', () => {
    const schema = z.object({
      pick: z.string().min(1).max(200).regex(/^\w+$/),
      confidence: z.number().min(0).max(1),
      reasons: z.array(z.string()).min(2).max(5),
      nested: z.object({ pattern: z.string(), minimum: z.number().int().positive() }),
      kind: z.discriminatedUnion('type', [
        z.object({ type: z.literal('a') }),
        z.object({ type: z.literal('b') }),
      ]),
    });
    const json = JSON.stringify(toJsonSchema(schema));
    for (const keyword of [
      'minLength',
      'maxLength',
      '"pattern":"',
      'maximum',
      'maxItems',
      'oneOf',
    ]) {
      expect(json).not.toContain(keyword);
    }
    expect(json).not.toContain('$schema');
    expect(json).not.toContain('"additionalProperties":{');
    const result = toJsonSchema(schema) as {
      additionalProperties: boolean;
      properties: { nested: { properties: object; additionalProperties: boolean } };
    };
    expect(result.additionalProperties).toBe(false);
    // Properties that share a keyword's name are kept.
    expect(Object.keys(result.properties.nested.properties)).toEqual(['pattern', 'minimum']);
    expect(result.properties.nested.additionalProperties).toBe(false);
  });
});

describe('readJson', () => {
  it.each([
    ['plain JSON', '{"ok":true}'],
    ['a code fence', 'Here you go:\n```json\n{"ok":true}\n```'],
    ['thinking first', '<think>let me see {"ok":false}</think>\n{"ok":true}'],
    ['words around it', 'Sure! {"ok":true} Hope that helps.'],
  ])('reads %s', (_name, text) => {
    expect(readJson(text)).toEqual({ ok: true });
  });

  it('throws on something that is not JSON', () => {
    expect(() => readJson('no idea')).toThrow(SyntaxError);
  });
});
