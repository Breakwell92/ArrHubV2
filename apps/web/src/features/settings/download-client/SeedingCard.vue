<script setup lang="ts">
import { SaveIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useGeneralSettingsStore } from '../_shared/general-settings-store';
import LoadState from '../_shared/LoadState.vue';
import { problemMessage } from '../_shared/problem';

/** When to stop seeding, from the general settings. Empty means no limit. */
const settings = useGeneralSettingsStore();
settings.keepFresh();

const ratio = shallowRef('');
const hours = shallowRef('');
watch(
  () => settings.data,
  (data) => {
    if (!data) return;
    ratio.value = data.seedRatio === undefined ? '' : String(data.seedRatio);
    hours.value =
      data.seedMinutes === undefined ? '' : String(Math.round(data.seedMinutes / 6) / 10);
  },
  { immediate: true },
);

const parse = (text: string) => (text.trim() === '' ? null : Number(text));
const ratioValue = computed(() => parse(ratio.value));
const minutesValue = computed(() => {
  const value = parse(hours.value);
  return value === null ? null : Math.round(value * 60);
});
const ratioProblem = computed(() =>
  ratioValue.value !== null && !(ratioValue.value >= 0) ? 'Give a number, such as 2.' : undefined,
);
const hoursProblem = computed(() =>
  minutesValue.value !== null && !(minutesValue.value >= 0)
    ? 'Give a number of hours, such as 168 for a week.'
    : undefined,
);
const changed = computed(
  () =>
    settings.data !== undefined &&
    (ratioValue.value !== (settings.data.seedRatio ?? null) ||
      minutesValue.value !== (settings.data.seedMinutes ?? null)),
);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');
const save = async () => {
  if (ratioProblem.value || hoursProblem.value || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    await settings.update({ seedRatio: ratioValue.value, seedMinutes: minutesValue.value });
    status.value = 'Saved.';
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Seeding</h2></CardTitle>
      <CardDescription>
        Stop seeding once either limit is reached. Leave both empty to seed for ever.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="settings.state" :error="settings.error" @retry="settings.refresh">
        <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
          <FieldGroup class="grid gap-4 sm:grid-cols-2">
            <Field :data-invalid="!!ratioProblem || undefined">
              <FieldLabel for="seed-ratio">Ratio</FieldLabel>
              <Input
                id="seed-ratio"
                v-model="ratio"
                inputmode="decimal"
                placeholder="No limit"
                class="h-11 md:h-9"
                :aria-invalid="!!ratioProblem || undefined"
              />
              <FieldError v-if="ratioProblem">{{ ratioProblem }}</FieldError>
            </Field>
            <Field :data-invalid="!!hoursProblem || undefined">
              <FieldLabel for="seed-hours">Time, in hours</FieldLabel>
              <Input
                id="seed-hours"
                v-model="hours"
                inputmode="decimal"
                placeholder="No limit"
                class="h-11 md:h-9"
                :aria-invalid="!!hoursProblem || undefined"
              />
              <FieldError v-if="hoursProblem">{{ hoursProblem }}</FieldError>
              <FieldDescription v-else>168 hours is a week.</FieldDescription>
            </Field>
          </FieldGroup>
          <Alert v-if="failure" variant="destructive" role="alert">
            <AlertDescription>{{ failure }}</AlertDescription>
          </Alert>
          <div class="flex items-center gap-3">
            <Button
              type="submit"
              variant="outline"
              class="h-11 md:h-9"
              :disabled="saving || !changed"
            >
              <Spinner v-if="saving" data-icon="inline-start" />
              <SaveIcon v-else data-icon="inline-start" />
              Save seeding
            </Button>
            <p role="status" class="text-sm text-muted-foreground">{{ changed ? '' : status }}</p>
          </div>
        </form>
      </LoadState>
    </CardContent>
  </Card>
</template>
