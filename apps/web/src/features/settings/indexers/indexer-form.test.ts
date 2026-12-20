import type { IndexerEntry, IndexerId } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import {
  chooseSource,
  indexerProblems,
  toCreateBody,
  toIndexerForm,
  toUpdateBody,
} from './indexer-form';

const indexer: IndexerEntry = {
  id: '00000000-0000-4000-8000-000000000007' as IndexerId,
  name: 'My Torznab',
  kind: 'torznab',
  baseUrl: 'http://192.168.1.10:9117/torznab',
  hasApiKey: true,
  enabled: true,
  priority: 7,
  minSeeders: 1,
  useFlareSolverr: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  health: { status: 'healthy', consecutiveFailures: 0 },
};

it('fills in a bundled indexer, and adds it by its definition', () => {
  const form = chooseSource(toIndexerForm(undefined, 8), 'nyaa', [
    { id: 'nyaa', name: 'Nyaa', baseUrl: 'https://nyaa.example' },
  ]);
  expect(indexerProblems(form)).toEqual({});
  expect(toCreateBody(form)).toEqual({
    kind: 'definition',
    definitionId: 'nyaa',
    name: 'Nyaa',
    baseUrl: 'https://nyaa.example',
    enabled: true,
    priority: 8,
    minSeeders: 1,
    useFlareSolverr: false,
  });
});

it('sends a Torznab key only when one is given', () => {
  const form = {
    ...toIndexerForm(undefined, 1),
    name: 'Jackett',
    baseUrl: 'http://jackett:9117/api',
  };
  expect(toCreateBody(form)).not.toHaveProperty('apiKey');
  expect(toCreateBody({ ...form, apiKey: 'key' })).toMatchObject({
    kind: 'torznab',
    apiKey: 'key',
  });
});

it('checks the numbers and the address', () => {
  const form = { ...toIndexerForm(undefined, 1), priority: '0', minSeeders: '1.5', baseUrl: 'x' };
  expect(Object.keys(indexerProblems(form))).toEqual(['name', 'baseUrl', 'priority', 'minSeeders']);
});

it('changes only what was edited, and never sends the saved key back', () => {
  const form = toIndexerForm(indexer, 1);
  expect(toUpdateBody(form, indexer)).toEqual({});
  form.priority = '2';
  form.apiKey = '';
  expect(toUpdateBody(form, indexer)).toEqual({ priority: 2 });
  form.apiKey = null;
  expect(toUpdateBody(form, indexer)).toEqual({ priority: 2, apiKey: null });
});
