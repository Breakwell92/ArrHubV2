<script setup lang="ts" generic="T extends string">
import { computed } from 'vue';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { FilterOption } from './filter-choice';

const { label, options, allLabel, modelValue } = defineProps<{
  /** Names the filter for screen readers, on the pills and on the dropdown. */
  label: string;
  options: readonly FilterOption<T>[];
  /** The dropdown's choice for no filter, such as "All types". The pills have none: tapping the chosen one again clears it. */
  allLabel: string;
  modelValue: T | undefined;
}>();

const emit = defineEmits<{ 'update:modelValue': [value: T | undefined] }>();

// Reka's Select can't hold an empty value, so "no filter" has a value of its own.
const all = '__all__';

const pick = (value: unknown) => {
  emit('update:modelValue', options.find((option) => option.value === value)?.value);
};

const selectValue = computed(() => modelValue ?? all);
// Given straight to the trigger, so it shows before the options have mounted.
const chosenLabel = computed(
  () => options.find((option) => option.value === modelValue)?.label ?? allLabel,
);

const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <!--
    Both are always rendered and CSS shows one: pills from md up, a dropdown below.
    display: none also takes the hidden one out of the accessibility tree.
  -->
  <div class="min-w-0">
    <ToggleGroup
      type="single"
      variant="outline"
      :spacing="2"
      :aria-label="label"
      :model-value="modelValue"
      class="hidden md:flex"
      @update:model-value="pick"
    >
      <ToggleGroupItem
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        :class="chipClass"
        :title="option.description"
      >
        {{ option.label }}
      </ToggleGroupItem>
    </ToggleGroup>

    <Select :model-value="selectValue" @update:model-value="pick">
      <SelectTrigger :aria-label="label" class="w-full data-[size=default]:h-11 md:hidden">
        <SelectValue>{{ chosenLabel }}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem :value="all">{{ allLabel }}</SelectItem>
        <SelectItem v-for="option in options" :key="option.value" :value="option.value">
          {{ option.label }}
        </SelectItem>
      </SelectContent>
    </Select>
  </div>
</template>
