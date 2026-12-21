import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it } from 'vitest';
import { dualAudio, unsure } from './fixtures';
import VerdictButton from './VerdictButton.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

const drawer = () => document.querySelector<HTMLElement>('[data-testid="verdict-drawer"]');

it('opens a drawer with every signal, marking the stage that decided', async () => {
  const wrapper = mount(VerdictButton, {
    props: { verdict: unsure, match: 'no_match', releaseName: '[FakeSubs] Frieren - 06' },
    attachTo: document.body,
  });
  const button = wrapper.get('button');
  expect(button.attributes('aria-label')).toBe(
    'Language: Unsure, 62% sure. Japanese audio, English subtitles. Not what you want. Why?',
  );
  expect(drawer()).toBeNull();

  await button.trigger('click');
  await flushPromises();
  const content = drawer();
  expect(content?.textContent).toContain('[FakeSubs] Frieren - 06');
  expect(content?.textContent).toContain('decided by the ai verdict');
  const stages = [...(content?.querySelectorAll('[data-stage]') ?? [])];
  expect(stages.map((stage) => stage.getAttribute('data-stage'))).toEqual([
    'release_name',
    'indexer_metadata',
    'file_list',
    'ai_judge',
    'downloaded_file_check',
  ]);
  const decided = content?.querySelector('[data-decided]');
  expect(decided?.getAttribute('data-stage')).toBe('ai_judge');
  expect(decided?.textContent).toContain('Decided');
  expect(content?.querySelectorAll('[data-testid="signal"]')).toHaveLength(3);
  expect(content?.textContent).toContain('Frieren - 06.mkv');
  expect(stages[1]?.textContent).toContain('Not run');
  expect(content?.querySelector('[data-testid="pick-reason"]')).toBeNull();
  wrapper.unmount();
});

it('shows why V2 picked the release it picked', async () => {
  const wrapper = mount(VerdictButton, {
    props: {
      verdict: dualAudio,
      match: 'match',
      releaseName: '[Judas] Frieren - 06',
      pick: { reason: 'Real dual audio from a trusted group', pickedBy: 'ai' },
    },
    attachTo: document.body,
  });
  await wrapper.get('button').trigger('click');
  await flushPromises();
  const pick = drawer()?.querySelector('[data-testid="pick-reason"]');
  expect(pick?.textContent).toContain('Picked by the AI model');
  expect(pick?.textContent).toContain('Real dual audio from a trusted group');
  wrapper.unmount();
});
