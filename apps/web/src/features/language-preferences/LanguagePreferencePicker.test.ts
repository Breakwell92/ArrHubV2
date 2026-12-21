import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import LanguagePreferencePicker from './LanguagePreferencePicker.vue';

const choices = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[data-choice]').map((choice) => choice.attributes('data-choice'));

it('offers the four preferences, each with what it means', () => {
  const wrapper = mount(LanguagePreferencePicker, {
    props: { modelValue: 'any', name: 'test', legend: 'Library default' },
  });
  expect(wrapper.get('legend').text()).toBe('Library default');
  expect(choices(wrapper)).toEqual([
    'english_required',
    'english_preferred',
    'original_preferred',
    'any',
  ]);
  const required = wrapper.get('[data-choice="english_required"]');
  expect(required.get('.font-medium').text()).toBe('English required');
  expect(required.text()).toContain('Only grab releases with English audio.');
  expect(wrapper.get<HTMLInputElement>('[data-choice="any"] input').element.checked).toBe(true);
});

it('offers following the default, saying what that is, as null', async () => {
  const wrapper = mount(LanguagePreferencePicker, {
    props: {
      modelValue: 'english_required',
      name: 'test',
      legend: 'Language',
      defaultPreference: 'english_preferred',
    },
  });
  expect(choices(wrapper)[0]).toBe('default');
  expect(wrapper.get('[data-choice="default"]').text()).toContain(
    'Follow the default: English preferred.',
  );
  await wrapper.get('[data-choice="default"] input').setValue(true);
  expect(wrapper.emitted('update:modelValue')).toEqual([[null]]);
  await wrapper.get('[data-choice="original_preferred"] input').setValue(true);
  expect(wrapper.emitted('update:modelValue')?.[1]).toEqual(['original_preferred']);
});

it('offers the default before it is known, and can be disabled', () => {
  const wrapper = mount(LanguagePreferencePicker, {
    props: {
      modelValue: null,
      name: 'test',
      legend: 'Language',
      offerDefault: true,
      disabled: true,
    },
  });
  expect(wrapper.get('[data-choice="default"]').text()).toContain('Follow the default');
  expect(wrapper.get<HTMLInputElement>('[data-choice="default"] input').element.checked).toBe(true);
  expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined();
});
