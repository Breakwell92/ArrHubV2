import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildOpenApi, renderOpenApi } from './openapi.js';

const document = buildOpenApi();
const refsIn = (value: unknown) =>
  [...JSON.stringify(value).matchAll(/"#\/components\/schemas\/(\w+)"/g)].map(
    ([, name = '']) => name,
  );

/** The components a value refers to, and the ones those refer to in turn. */
const reachable = (value: unknown) => {
  const found = new Set<string>();
  const visit = (part: unknown) => {
    for (const name of refsIn(part)) {
      if (found.has(name)) continue;
      found.add(name);
      visit(document.components.schemas[name]);
    }
  };
  visit(value);
  return found;
};

const operations = Object.values(document.paths).flatMap((path) => Object.values(path)) as {
  operationId: string;
  responses: object;
}[];

describe('openapi.json', () => {
  it('is up to date: if this fails, run `pnpm build` and commit it', () => {
    const committed = readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8');
    expect(committed.replaceAll('\r\n', '\n') === renderOpenApi()).toBe(true);
  });

  it('refers only to components it has, and has no others', () => {
    const names = Object.keys(document.components.schemas);
    expect([...reachable(document.paths)].sort()).toEqual([...names].sort());
    expect(JSON.stringify(document)).not.toMatch(/inline\d|__shared|\$defs/);
  });

  it('never answers with a secret or an indexer download address', () => {
    for (const { responses } of operations) expect(reachable(responses)).not.toContain('Secret');
    const withField = (field: string) =>
      operations
        .filter(({ responses }) => {
          const schemas = [...reachable(responses)].map(
            (name) => document.components.schemas[name],
          );
          return JSON.stringify([responses, schemas]).includes(`"${field}":`);
        })
        .map(({ operationId }) => operationId);
    for (const field of ['apiKey', 'password', 'tokenHash', 'torrentUrl', 'guid']) {
      expect(withField(field)).toEqual([]);
    }
    // Only these, for admins, with links built by `shareableMagnet`, which leaves out any key.
    expect(withField('magnetUri').sort()).toEqual(['files.listMagnets', 'search.magnet']);
    expect(document.components.schemas.Secret).toMatchObject({ writeOnly: true });
    expect(reachable(document.paths['/api/ai/settings'])).toContain('Secret');
  });
});
