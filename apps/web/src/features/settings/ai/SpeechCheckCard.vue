<script setup lang="ts">
import { PowerOffIcon, SaveIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { fieldErrors, isWebAddress, problemMessage } from '../_shared/problem';
import { useAiSettingsStore } from './ai-settings-store';

/** The speech model that names the language of untagged audio after a download, or off. */
const store = useAiSettingsStore();
const savedUrl = computed(() => store.data?.speechCheckUrl);

const url = shallowRef('');
watch(
  savedUrl,
  (saved) => {
    url.value = saved ?? '';
  },
  { immediate: true },
);
const changed = computed(() => url.value.trim() !== '' && url.value.trim() !== savedUrl.value);
const problem = computed(() =>
  url.value.trim() === '' || isWebAddress(url.value.trim())
    ? undefined
    : 'Give an http or https address, such as http://127.0.0.1:9000/v1.',
);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');
const send = async (speechCheckUrl: string | null, done: string) => {
  saving.value = true;
  failure.value = undefined;
  status.value = '';
  try {
    await store.update({ speechCheckUrl });
    status.value = done;
  } catch (reason) {
    failure.value = fieldErrors(reason)['speechCheckUrl'] ?? problemMessage(reason);
  } finally {
    saving.value = false;
  }
};
const save = () => {
  if (problem.value || !changed.value) return;
  void send(url.value.trim(), 'Saved. The check is on.');
};
const turnOff = () => send(null, 'The check is off.');

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Speech language check</h2></CardTitle>
      <CardDescription>
        After a download, a file whose audio has no language tag can be checked by a speech model,
        such as Whisper on another PC. It hears 30 seconds of audio and nothing else.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
        <p class="text-sm font-medium" data-testid="speech-state">
          {{ savedUrl ? 'On' : 'Off: untagged audio stays unknown.' }}
        </p>
        <Field :data-invalid="!!problem || undefined">
          <FieldLabel for="ai-speech-url">Speech model address</FieldLabel>
          <Input
            id="ai-speech-url"
            v-model="url"
            type="url"
            inputmode="url"
            spellcheck="false"
            autocomplete="off"
            placeholder="http://127.0.0.1:9000/v1"
            :aria-invalid="!!problem || undefined"
            :class="inputClass"
          />
          <FieldError v-if="problem">{{ problem }}</FieldError>
          <FieldDescription v-else>An OpenAI-compatible transcription API.</FieldDescription>
        </Field>
        <Alert v-if="failure" variant="destructive" role="alert">
          <AlertDescription>{{ failure }}</AlertDescription>
        </Alert>
        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            variant="outline"
            :class="inputClass"
            :disabled="saving || !changed || !!problem"
          >
            <Spinner v-if="saving" data-icon="inline-start" />
            <SaveIcon v-else data-icon="inline-start" />
            Save
          </Button>
          <Button
            v-if="savedUrl"
            type="button"
            variant="ghost"
            :class="inputClass"
            :disabled="saving"
            @click="turnOff"
          >
            <PowerOffIcon data-icon="inline-start" />
            Turn off
          </Button>
          <p role="status" class="text-sm text-muted-foreground" data-testid="speech-status">
            {{ changed ? 'Not saved yet' : status }}
          </p>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
