import type { DownloadClientConfig } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { categoryProblem, formProblems, toChanges, toForm } from './form';

const saved: DownloadClientConfig = {
  baseUrl: 'http://192.168.1.10:8080',
  username: 'admin',
  hasPassword: true,
  vpnInterface: 'wg0',
  categories: { film: 'arrhub-films', series: 'arrhub-series', anime: 'arrhub-anime' },
};

it('only takes categories of its own', () => {
  expect(categoryProblem('arrhub-films')).toBeUndefined();
  expect(categoryProblem('radarr')).toMatch(/Radarr and Sonarr/);
  expect(categoryProblem('tv-sonarr')).toMatch(/^Start it with arrhub-/);
  expect(categoryProblem('arrhub-')).toMatch(/name after/);
  expect(categoryProblem('')).toMatch(/Give it/);
  expect(categoryProblem('arrhub-my films')).toMatch(/spaces/);
});

it('checks the address and every category', () => {
  expect(formProblems(toForm(saved))).toEqual({});
  const form = toForm({ hasPassword: false, categories: { film: 'v2-film' } });
  expect(Object.keys(formProblems(form))).toEqual([
    'baseUrl',
    'categories.film',
    'categories.series',
    'categories.anime',
  ]);
});

it('sends only what changed, and never a password left empty', () => {
  const form = toForm(saved);
  expect(toChanges(form, saved)).toEqual({});
  form.password = '';
  form.username = ' ';
  form.categories.anime = 'arrhub-cartoons';
  expect(toChanges(form, saved)).toEqual({
    username: null,
    categories: { anime: 'arrhub-cartoons' },
  });
  form.password = 'secret';
  form.vpnInterface = '';
  expect(toChanges(form, saved)).toMatchObject({ password: 'secret', vpnInterface: null });
  form.password = null;
  expect(toChanges(form, saved)).toMatchObject({ password: null });
});

it('sends the container setting only when it changed, and reads a missing one as off', () => {
  const form = toForm(saved);
  expect(form.inContainer).toBe(false);
  form.inContainer = true;
  expect(toChanges(form, saved)).toEqual({ inContainer: true });
  const contained = { ...saved, inContainer: true };
  expect(toForm(contained).inContainer).toBe(true);
  expect(toChanges(toForm(contained), contained)).toEqual({});
  form.inContainer = false;
  expect(toChanges(form, contained)).toEqual({ inContainer: false });
});
