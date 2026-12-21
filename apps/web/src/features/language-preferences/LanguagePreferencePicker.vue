<script setup lang="ts">
import type { LanguagePreference } from '@arrhub/contracts';
import { computed } from 'vue';
import { FieldDescription, FieldLegend, FieldSet } from '@/components/ui/field';
import { languagePreferences, preferenceExplanations, preferenceLabels } from './preferences';

/**
 * The four language preferences as a list of choices, each with what it means. With a
 * `defaultPreference`, it also offers following the default, which is null.
 */
const preference = defineModel<LanguagePreference | null>({ required: true });
const props = defineProps<{
  /** Names the radio group, so it must be unique on the page. */
  name: string;
  legend: string;
  description?: string;
  /** What following the default means for this title, when it has the choice. */
  defaultPreference?: LanguagePreference | undefined;
  /** Following the default is offered, though what it is isn't known yet. */
  offerDefault?: boolean;
  disabled?: boolean;
}>();

interface Choice {
  key: string;
  value: LanguagePreference | null;
  label: string;
  explanation: string;
}

const choices = computed((): Choice[] => {
  const own = languagePreferences.map((value) => ({
    key: value,
    value,
    label: preferenceLabels[value],
    explanation: preferenceExplanations[value],
  }));
  if (props.defaultPreference === undefined && !props.offerDefault) return own;
  const following = props.defaultPreference
    ? `Follow the default: ${preferenceLabels[props.defaultPreference]}.`
    : 'Follow the default in Language settings.';
  return [{ key: 'default', value: null, label: 'Default', explanation: following }, ...own];
});
</script>

<template>
  <FieldSet class="gap-0" :disabled>
    <FieldLegend variant="label" class="mb-1">{{ legend }}</FieldLegend>
    <FieldDescription v-if="description" class="mb-3">{{ description }}</FieldDescription>
    <div class="flex flex-col gap-1.5">
      <label
        v-for="choice in choices"
        :key="choice.key"
        :data-choice="choice.key"
        class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors has-checked:border-primary has-checked:bg-primary/8 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60"
      >
        <input
          v-model="preference"
          type="radio"
          :name
          :value="choice.value"
          class="mt-0.5 size-4 shrink-0 accent-primary outline-none"
        />
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-sm leading-tight font-medium">{{ choice.label }}</span>
          <span class="text-xs leading-snug text-muted-foreground">{{ choice.explanation }}</span>
        </span>
      </label>
    </div>
  </FieldSet>
</template>
