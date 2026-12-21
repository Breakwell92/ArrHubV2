<script setup lang="ts">
import type { AiFallback } from '@arrhub/contracts';
import { PlugZapIcon, SaveIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { type AiConfigChanges, useAiSettingsStore } from './ai-settings-store';
import EndpointFields from './EndpointFields.vue';
import { useEndpointEditor } from './use-endpoint-editor';

/** What ArrHub does when the local model doesn't answer: ask a frontier model, or go without. */
const store = useAiSettingsStore();
const {
  saved,
  form,
  attempted,
  valid,
  shownProblems,
  touch,
  changes: endpointChanges,
  changed: endpointChanged,
  keyDropped,
  refused,
  test,
  testing,
  testFailure,
  checkResult,
} = useEndpointEditor('frontier', 'anthropic');

const choices: { value: AiFallback; label: string; explanation: string }[] = [
  {
    value: 'none',
    label: 'No AI',
    explanation: 'The rules pick on their own, or ask you, as the behaviour below says.',
  },
  {
    value: 'frontier',
    label: 'A frontier model',
    explanation: 'Such as Claude, by API key. Asked only when the local model fails.',
  },
];

const fallback = shallowRef<AiFallback>('none');
watch(
  () => store.data?.fallback,
  (saved) => {
    if (saved) fallback.value = saved;
  },
  { immediate: true },
);
const frontier = computed(() => fallback.value === 'frontier');

const body = computed((): AiConfigChanges => {
  const changes: AiConfigChanges = {};
  if (fallback.value !== store.data?.fallback) changes.fallback = fallback.value;
  if (frontier.value && endpointChanged.value) changes.frontier = endpointChanges.value;
  return changes;
});
const changed = computed(() => Object.keys(body.value).length > 0);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');

const save = async () => {
  attempted.value = true;
  status.value = '';
  if ((frontier.value && !valid.value) || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    await store.update(body.value);
    status.value = 'Saved.';
  } catch (reason) {
    failure.value = refused(reason);
  } finally {
    saving.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Fallback</h2></CardTitle>
      <CardDescription>When the local model is off, busy or too slow.</CardDescription>
    </CardHeader>
    <CardContent>
      <form class="flex flex-col gap-6" novalidate @submit.prevent="save">
        <FieldSet class="gap-0">
          <FieldLegend variant="label" class="mb-3">If the local model doesn't answer</FieldLegend>
          <div class="flex flex-col gap-1.5">
            <label
              v-for="choice in choices"
              :key="choice.value"
              class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors has-checked:border-primary has-checked:bg-primary/8 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                v-model="fallback"
                type="radio"
                name="ai-fallback"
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

        <EndpointFields
          v-if="frontier"
          v-model:protocol="form.protocol"
          v-model:base-url="form.baseUrl"
          v-model:model="form.model"
          v-model:api-key="form.apiKey"
          id-prefix="ai-frontier"
          choose-protocol
          :saved
          :problems="shownProblems"
          :key-dropped
          address-placeholder="https://api.example.com/v1"
          model-placeholder="The model's name"
          key-description="From the provider's console. It is sent only to this address."
          @touch="touch"
        />

        <CheckResultAlert v-if="frontier && checkResult" :result="checkResult" />
        <Alert v-if="failure || testFailure" variant="destructive" role="alert">
          <AlertDescription>{{ failure ?? testFailure }}</AlertDescription>
        </Alert>

        <div class="flex flex-wrap items-center gap-2">
          <Button type="submit" :class="inputClass" :disabled="saving || !changed">
            <Spinner v-if="saving" data-icon="inline-start" />
            <SaveIcon v-else data-icon="inline-start" />
            Save
          </Button>
          <Button
            v-if="frontier"
            type="button"
            variant="outline"
            :class="inputClass"
            :disabled="testing || !valid"
            @click="test"
          >
            <Spinner v-if="testing" data-icon="inline-start" />
            <PlugZapIcon v-else data-icon="inline-start" />
            Test connection
          </Button>
          <p role="status" class="text-sm text-muted-foreground" data-testid="fallback-status">
            {{ changed ? 'Not saved yet' : status }}
          </p>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
