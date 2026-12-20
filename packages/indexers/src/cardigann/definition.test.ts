import { describe, expect, it } from 'vitest';
import { parseDefinition } from './definition.js';
import { DefinitionError } from './errors.js';

const minimal = (
  extra = '',
  fields = 'title: {selector: a}\n    download: {selector: a, attribute: href}\n    size: {text: 1}',
) => `
id: example
name: Example
type: public
links: [https://site.example]
caps:
  categorymappings:
    - {id: 1, cat: Movies, desc: Films}
    - {id: 1, cat: TV, desc: Films and TV}
    - {id: a_b, cat: Console, desc: Consoles, platforms: [switch]}
  modes:
    search: [q]
    movie-search: [q, imdbid]
${extra}
search:
  paths:
    - path: search
  rows:
    selector: tr
  fields:
    ${fields}
`;

describe('parseDefinition', () => {
  it('reads a definition and merges categories mapped twice', () => {
    const definition = parseDefinition(minimal());
    expect(definition.links).toEqual(['https://site.example/']);
    expect(definition.modes['movie-search']).toEqual(new Set(['q', 'imdbid']));
    expect(definition.categories).toEqual([
      {
        siteId: '1',
        category: { id: 1, name: 'Films', mediaTypes: ['film', 'series', 'anime'], platforms: [] },
      },
      {
        siteId: 'a_b',
        category: {
          id: expect.any(Number) as number,
          name: 'Consoles',
          mediaTypes: ['game'],
          platforms: ['switch'],
        },
      },
    ]);
  });

  it('gives ids that are not numbers the same number every time', () => {
    const id = (text: string) =>
      parseDefinition(text).categories.find(({ siteId }) => siteId === 'a_b')?.category.id;
    expect(id(minimal())).toBe(id(minimal().replace('- {id: 1, cat: TV, desc: Films and TV}', '')));
    expect(id(minimal())).toBeGreaterThanOrEqual(1_000_000_000);
  });

  it('reads settings with their defaults, and skips notes', () => {
    const definition = parseDefinition(
      minimal(`settings:
  - {name: info_x, type: info, label: Note}
  - {name: strip, type: checkbox, label: Strip, default: true}
  - {name: sort, type: select, label: Sort, default: 2, options: {1: old, 2: new}}
  - {name: mirror, type: text, label: Mirror}`),
    );
    expect(definition.settings).toEqual([
      { name: 'strip', type: 'checkbox', default: true },
      { name: 'sort', type: 'select', default: '2', options: ['1', '2'] },
      { name: 'mirror', type: 'text', default: '' },
    ]);
  });

  const refusals: [string, string][] = [
    ['a private site', minimal().replace('type: public', 'type: private')],
    ['a login', minimal('login:\n  path: login.php')],
    ['a password setting', minimal('settings:\n  - {name: password, type: password, label: P}')],
    ['a download block', minimal('download:\n  selectors: [{selector: a}]')],
    ['a field with remove', minimal('', 'title: {selector: a, remove: span}')],
    ['an unknown filter', minimal('', 'title: {selector: a, filters: [{name: fuzzytime}]}')],
    [
      'a slow pattern',
      minimal('', 'title: {selector: a, filters: [{name: re_replace, args: ["(a+)+", ""]}]}'),
    ],
    ['an unknown category', minimal().replace('cat: Movies', 'cat: Films')],
    ['an unknown platform', minimal().replace('[switch]', '[amiga]')],
    ['a broken template', minimal().replace('path: search', 'path: "{{ if .Keywords }}"')],
    ['a field without a selector', minimal('', 'title: {attribute: href}')],
    ['a broken selector', minimal('', 'title: {selector: "td:nth-child("}')],
    ['YAML aliases', minimal('x: &a [1]\ny: *a')],
    ['bad YAML', 'id: [unclosed'],
  ];
  it.each(refusals)('refuses %s', (_, text) => {
    expect(() => parseDefinition(text)).toThrow(DefinitionError);
  });
});
