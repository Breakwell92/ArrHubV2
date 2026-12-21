import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { dualAudio, signal, unsure, verdictOf } from './fixtures';
import VerdictBadge from './VerdictBadge.vue';

it('shows the kind of audio and the confidence', () => {
  const badge = mount(VerdictBadge, { props: { verdict: dualAudio } });
  expect(badge.text()).toBe('Dual audio 94%');
  expect(badge.attributes('data-kind')).toBe('dual');
  expect(badge.classes()).toContain('bg-secondary');
});

it('colours by how it meets the preference, when that is known', () => {
  const match = mount(VerdictBadge, { props: { verdict: dualAudio, match: 'match' } });
  expect(match.classes()).toContain('text-brand');
  expect(match.text()).toContain('What you want');
  const subtitles = verdictOf(signal('release_name', ['ja'], ['en'], 0.9, 'SubsPlease'));
  const fallback = mount(VerdictBadge, { props: { verdict: subtitles, match: 'fallback' } });
  expect(fallback.text()).toContain('Subtitles only 90%');
  expect(fallback.classes()).toContain('text-warning');
  const wrong = mount(VerdictBadge, { props: { verdict: subtitles, match: 'no_match' } });
  expect(wrong.classes()).toContain('text-destructive');
});

it('says unsure below the threshold, and has a short label for tight places', () => {
  const badge = mount(VerdictBadge, { props: { verdict: unsure, match: 'no_match' } });
  expect(badge.text()).toContain('Unsure 62%');
  expect(badge.classes()).toContain('text-warning');
  const english = verdictOf(signal('release_name', ['en'], [], 0.97, 'English Dub'));
  expect(mount(VerdictBadge, { props: { verdict: english, compact: true } }).text()).toBe(
    'English 97%',
  );
  const raw = verdictOf(signal('release_name', ['ja'], [], 0.9, 'RAW'));
  expect(mount(VerdictBadge, { props: { verdict: raw } }).text()).toBe('Original only 90%');
});
