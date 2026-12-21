<script setup lang="ts">
import type { AiConfig } from '@arrhub/contracts';
import { computed, shallowRef } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { problemMessage } from '../_shared/problem';
import SettingsSwitch from '../_shared/SettingsSwitch.vue';
import { useAiSettingsStore } from './ai-settings-store';

type AutoGrab = AiConfig['autoGrab'];

/** Whether a pick is grabbed or offered, and what happens with no model at all. Saved as changed. */
const store = useAiSettingsStore();

const choices: { value: AutoGrab; label: string; explanation: string }[] = [
  {
    value: 'when_confident',
    label: 'Grab when confident',
    explanation: 'A pick that clears the confidence threshold is grabbed. Anything less asks you.',
  },
  {
    value: 'always_ask',
    label: 'Always ask',
    explanation: 'Every pick waits for you to grab it.',
  },
];

const status = shallowRef('');
const save = async (change: Pick<AiConfig, 'autoGrab'> | Pick<AiConfig, 'autoPickClosest'>) => {
  status.value = 'Saving…';
  try {
    await store.update(change);
    status.value = 'Saved.';
  } catch (reason) {
    status.value = problemMessage(reason);
  }
};

const autoGrab = computed({
  get: () => store.data?.autoGrab,
  set: (value) => {
    if (value && value !== store.data?.autoGrab) void save({ autoGrab: value });
  },
});
const autoPickClosest = computed({
  get: () => store.data?.autoPickClosest ?? true,
  set: (value: boolean) => {
    void save({ autoPickClosest: value });
  },
});
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Behaviour</h2></CardTitle>
      <CardDescription>Once a release is picked. Saved as you change it.</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-6">
      <FieldSet class="gap-0">
        <FieldLegend variant="label" class="mb-3">When a pick is made</FieldLegend>
        <div class="flex flex-col gap-1.5">
          <label
            v-for="choice in choices"
            :key="choice.value"
            class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors has-checked:border-primary has-checked:bg-primary/8 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          >
            <input
              v-model="autoGrab"
              type="radio"
              name="ai-auto-grab"
              :value="choice.value"
              class="mt-0.5 size-4 shrink-0 accent-primary outline-none"
            />
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="text-sm leading-tight font-medium">{{ choice.label }}</span>
              <span class="text-xs leading-snug text-muted-foreground">
                {{ choice.explanation }}
              </span>
            </span>
          </label>
        </div>
      </FieldSet>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="ai-auto-pick-closest">Auto-pick closest match</FieldLabel>
          <FieldDescription>
            With no model reachable, grab the release the rules score highest instead of asking.
          </FieldDescription>
        </FieldContent>
        <SettingsSwitch id="ai-auto-pick-closest" v-model="autoPickClosest" />
      </Field>
      <p role="status" class="text-sm text-muted-foreground" data-testid="behaviour-status">
        {{ status }}
      </p>
    </CardContent>
  </Card>
</template>
