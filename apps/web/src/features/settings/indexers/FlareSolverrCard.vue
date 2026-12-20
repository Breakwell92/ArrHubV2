<script setup lang="ts">
import { SaveIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useGeneralSettingsStore } from '../_shared/general-settings-store';
import LoadState from '../_shared/LoadState.vue';
import { isWebAddress, problemMessage } from '../_shared/problem';

/** The FlareSolverr address, from the general settings. Empty turns it off. */
const settings = useGeneralSettingsStore();
settings.keepFresh();

const url = shallowRef('');
watch(
  () => settings.data?.flareSolverrUrl,
  (saved) => {
    url.value = saved ?? '';
  },
  { immediate: true },
);

const problem = computed(() =>
  url.value.trim() === '' || isWebAddress(url.value.trim())
    ? undefined
    : 'Give an http or https address, such as http://192.168.1.10:8191.',
);
const changed = computed(
  () => settings.data !== undefined && url.value.trim() !== (settings.data.flareSolverrUrl ?? ''),
);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');
const save = async () => {
  if (problem.value || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    await settings.update({ flareSolverrUrl: url.value.trim() === '' ? null : url.value.trim() });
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
      <CardTitle><h2>FlareSolverr</h2></CardTitle>
      <CardDescription>
        Gets past Cloudflare challenges for the indexers that are set to use it.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="settings.state" :error="settings.error" @retry="settings.refresh">
        <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
          <Field :data-invalid="!!problem || undefined">
            <FieldLabel for="flaresolverr-url">Address</FieldLabel>
            <Input
              id="flaresolverr-url"
              v-model="url"
              type="url"
              inputmode="url"
              spellcheck="false"
              placeholder="http://192.168.1.10:8191"
              class="h-11 md:h-9"
              :aria-invalid="!!problem || undefined"
            />
            <FieldError v-if="problem">{{ problem }}</FieldError>
            <FieldDescription v-else
              >Leave it empty if you don't run FlareSolverr.</FieldDescription
            >
          </Field>
          <Alert v-if="failure" variant="destructive" role="alert">
            <AlertDescription>{{ failure }}</AlertDescription>
          </Alert>
          <div class="flex items-center gap-3">
            <Button
              type="submit"
              variant="outline"
              class="h-11 md:h-9"
              :disabled="saving || !changed || !!problem"
            >
              <Spinner v-if="saving" data-icon="inline-start" />
              <SaveIcon v-else data-icon="inline-start" />
              Save address
            </Button>
            <p role="status" class="text-sm text-muted-foreground">{{ changed ? '' : status }}</p>
          </div>
        </form>
      </LoadState>
    </CardContent>
  </Card>
</template>
