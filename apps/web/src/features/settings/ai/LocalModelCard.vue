<script setup lang="ts">
import { PlugZapIcon, SaveIcon, Trash2Icon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { problemMessage } from '../_shared/problem';
import { type AiConfigChanges, useAiSettingsStore } from './ai-settings-store';
import EndpointFields from './EndpointFields.vue';
import { timeoutProblem } from './endpoint-form';
import { useEndpointEditor } from './use-endpoint-editor';

/** The local model that ArrHub asks first, and how long it waits for any model. */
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
} = useEndpointEditor('local', 'openai');

const timeout = shallowRef('30');
watch(
  () => store.data?.timeoutSeconds,
  (seconds) => {
    if (seconds !== undefined) timeout.value = String(seconds);
  },
  { immediate: true },
);
const timeoutChanged = computed(() => Number(timeout.value) !== store.data?.timeoutSeconds);
const timeoutError = computed(() => timeoutProblem(timeout.value));

const body = computed((): AiConfigChanges => {
  const changes: AiConfigChanges = {};
  if (endpointChanged.value) changes.local = endpointChanges.value;
  if (timeoutChanged.value) changes.timeoutSeconds = Number(timeout.value);
  return changes;
});
const changed = computed(() => Object.keys(body.value).length > 0);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');

const save = async () => {
  attempted.value = true;
  status.value = '';
  // A saved endpoint only needs checking when it is being changed.
  const checkEndpoint = endpointChanged.value || !saved.value;
  if ((checkEndpoint && !valid.value) || timeoutError.value || !changed.value) return;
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

const confirming = shallowRef(false);
const removing = shallowRef(false);
const removeFailure = shallowRef<string>();
const remove = async () => {
  removing.value = true;
  removeFailure.value = undefined;
  try {
    await store.update({ local: null });
    confirming.value = false;
    status.value = 'Removed. No local model is asked.';
  } catch (reason) {
    removeFailure.value = problemMessage(reason);
  } finally {
    removing.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Local AI</h2></CardTitle>
      <CardDescription>
        A model on your own network, through an OpenAI-compatible API such as Ollama's. ArrHub asks
        it first. Changes take effect when you save.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form class="flex flex-col gap-6" novalidate @submit.prevent="save">
        <EndpointFields
          v-model:protocol="form.protocol"
          v-model:base-url="form.baseUrl"
          v-model:model="form.model"
          v-model:api-key="form.apiKey"
          id-prefix="ai-local"
          :saved
          :problems="shownProblems"
          :key-dropped="keyDropped"
          address-placeholder="http://127.0.0.1:11434/v1"
          model-placeholder="qwen3:14b"
          key-description="Most local servers need none."
          @touch="touch"
        />
        <Field :data-invalid="!!timeoutError || undefined">
          <FieldLabel for="ai-timeout">Timeout in seconds</FieldLabel>
          <Input
            id="ai-timeout"
            v-model="timeout"
            type="number"
            inputmode="numeric"
            min="1"
            max="600"
            step="1"
            :aria-invalid="!!timeoutError || undefined"
            :class="[inputClass, 'w-32']"
          />
          <FieldError v-if="timeoutError">{{ timeoutError }}</FieldError>
          <FieldDescription v-else>
            How long to wait for any model, local or fallback, before going on without it.
          </FieldDescription>
        </Field>

        <CheckResultAlert v-if="checkResult" :result="checkResult" />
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
          <Button
            v-if="saved"
            type="button"
            variant="ghost"
            :class="[inputClass, 'text-destructive']"
            @click="confirming = true"
          >
            <Trash2Icon data-icon="inline-start" />
            Remove
          </Button>
          <p role="status" class="text-sm text-muted-foreground" data-testid="local-status">
            {{ changed ? 'Not saved yet' : status }}
          </p>
        </div>
      </form>
    </CardContent>

    <AlertDialog :open="confirming" @update:open="(open) => !removing && (confirming = open)">
      <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove the local model?</AlertDialogTitle>
          <AlertDialogDescription>
            ArrHub stops asking it, and its saved key is deleted. The fallback, if there is one, is
            asked instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p v-if="removeFailure" role="alert" class="text-sm text-destructive">
          {{ removeFailure }}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="removing">Cancel</AlertDialogCancel>
          <Button variant="destructive" :disabled="removing" @click="remove">
            <Spinner v-if="removing" data-icon="inline-start" />
            Remove local model
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Card>
</template>
