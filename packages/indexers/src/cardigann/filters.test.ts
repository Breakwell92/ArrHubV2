import { describe, expect, it } from 'vitest';
import { DefinitionError } from './errors.js';
import { applyFilters, compileFilters, type FilterDefinition } from './filters.js';
import type { Value } from './template.js';

const variables = new Map<string, Value>([['.Config.sitelink', 'https://site.example/']]);
const run = (value: string, ...filters: FilterDefinition[]) =>
  applyFilters(value, compileFilters(filters), variables);

describe('filters', () => {
  it('edits text', () => {
    expect(run('b', { name: 'append', args: '!' }, { name: 'prepend', args: 'a' })).toBe('ab!');
    expect(run('Окт', { name: 'replace', args: ['Окт', 'Oct'] })).toBe('Oct');
    expect(run(' Ab ', { name: 'trim' }, { name: 'tolower' })).toBe('ab');
    expect(run('--a--', { name: 'trim', args: '-' }, { name: 'toupper' })).toBe('A');
  });

  it('fills templates in arguments', () => {
    expect(
      run('https://yts.mx/movies/x', {
        name: 're_replace',
        args: [String.raw`^https?:\/\/yts\.(mx|lt)\/`, '{{ .Config.sitelink }}'],
      }),
    ).toBe('https://site.example/movies/x');
  });

  it('picks with regexp, split and querystring', () => {
    expect(run('magnet:?xt=urn:btih:ABC123', { name: 'regexp', args: 'btih:(\\w+)' })).toBe(
      'ABC123',
    );
    expect(run('nothing', { name: 'regexp', args: '(\\d+)' })).toBe('');
    expect(run('/?c=1_2', { name: 'split', args: ['=', -1] })).toBe('1_2');
    expect(run('/?c=1_2', { name: 'split', args: ['=', 5] })).toBe('');
    expect(run('/dl.php?id=42&x=1', { name: 'querystring', args: 'id' })).toBe('42');
    expect(run('a+b%20c', { name: 'urldecode' })).toBe('a b c');
    expect(run('a b&c', { name: 'urlencode' })).toBe('a+b%26c');
  });

  it('parses dates', () => {
    expect(
      run(
        '2023-11-14 22:13',
        { name: 'append', args: ' -00:00' },
        {
          name: 'dateparse',
          args: 'yyyy-MM-dd HH:mm zzz',
        },
      ),
    ).toBe('2023-11-14T22:13:00.000Z');
  });

  it('cuts very long text before filters run', () => {
    expect(run('a'.repeat(10_000), { name: 'append', args: '' })).toHaveLength(4096);
  });

  it('refuses filters it does not have, or arguments that do not fit', () => {
    for (const filter of [
      { name: 'timeago' },
      { name: 'append' },
      { name: 'split', args: ['=', 'x'] },
      { name: 're_replace', args: ['(a+)+', ''] },
      { name: 'dateparse', args: 'yyyy g' },
    ]) {
      expect(() => compileFilters([filter]), filter.name).toThrow(DefinitionError);
    }
  });
});
