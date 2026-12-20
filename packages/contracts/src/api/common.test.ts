import { describe, expect, it } from 'vitest';
import { mergePatch, routes } from './index.js';

const query = routes.library.list.query;

describe('list queries', () => {
  it('reads the strings a URL holds', () => {
    expect(query.parse({ page: '2', pageSize: '20', sort: '-year', status: 'wanted' })).toEqual({
      page: 2,
      pageSize: 20,
      sort: '-year',
      status: ['wanted'],
    });
  });

  it('takes a repeated filter as any of its values', () => {
    expect(query.parse({ mediaType: ['film', 'anime'] }).mediaType).toEqual(['film', 'anime']);
  });

  it('has defaults', () => {
    expect(query.parse({})).toEqual({ page: 1, pageSize: 50, sort: 'title' });
  });

  it.each([
    { page: '0' },
    { page: 'two' },
    { pageSize: '201' },
    { sort: 'overview' },
    { sort: '--title' },
    { status: 'lost' },
    { colour: 'red' },
  ])('refuses %o', (bad) => {
    expect(query.safeParse(bad).success).toBe(false);
  });

  it('reads booleans, and nothing that only looks like one', () => {
    const remove = routes.queue.remove.query;
    expect(remove.parse({ blocklist: 'true', searchAgain: 'false' })).toEqual({
      blocklist: true,
      searchAgain: false,
    });
    expect(remove.safeParse({ blocklist: '1' }).success).toBe(false);
  });
});

describe('mergePatch', () => {
  it('keeps what is left out, clears null, merges objects and replaces arrays', () => {
    const stored = { name: 'a', note: 'b', nested: { x: 1, y: 2 }, list: [1, 2] };
    expect(mergePatch(stored, { note: null, nested: { y: 3 }, list: [9] })).toEqual({
      name: 'a',
      nested: { x: 1, y: 3 },
      list: [9],
    });
    expect(stored.nested).toEqual({ x: 1, y: 2 });
  });

  it('takes undefined as left out, and drops nulls inside a new object', () => {
    expect(mergePatch({ a: 1 }, { a: undefined, b: { c: null, d: 2 } })).toEqual({
      a: 1,
      b: { d: 2 },
    });
  });
});
