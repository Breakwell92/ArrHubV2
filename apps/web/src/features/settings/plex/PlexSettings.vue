<script setup lang="ts">
import { PlugZapIcon, SaveIcon } from '@lucide/vue';
import { computed, onMounted, shallowRef, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { isWebAddress, problemMessage } from '../_shared/problem';
import SecretField from '../_shared/SecretField.vue';
import { type PlexConfig, plexApi, type PlexTestResult, type UpdatePlex } from './plex-api';

const saved = shallowRef<PlexConfig>();
const url = shallowRef('');
// Undefined keeps the saved token, a string replaces it, null removes it.
const token = shallowRef<string | null | undefined>();
const failure = shallowRef<string>();
const busy = shallowRef<'save' | 'test'>();
const tested = shallowRef<PlexTestResult>();
const attempted = shallowRef(false);
// A test result is for the address and token it was run with.
watch([url, token], () => {
  tested.value = undefined;
});

const load = async () => {
  try {
    saved.value = await plexApi.get();
    url.value = saved.value.url ?? '';
    token.value = undefined;
  } catch (reason) {
    failure.value = problemMessage(reason);
  }
};
onMounted(load);

const urlProblem = computed(() =>
  url.value.trim() !== '' && !isWebAddress(url.value.trim())
    ? 'Give an http or https address, such as http://192.168.1.10:32400.'
    : undefined,
);
const changes = computed((): UpdatePlex => {
  const trimmed = url.value.trim();
  return {
    ...(trimmed !== (saved.value?.url ?? '') && { url: trimmed === '' ? null : trimmed }),
    ...(token.value !== undefined && { token: token.value }),
  };
});

const run = async (kind: 'save' | 'test') => {
  attempted.value = true;
  if (urlProblem.value) return;
  busy.value = kind;
  failure.value = undefined;
  try {
    if (kind === 'test') tested.value = await plexApi.test(changes.value);
    else {
      saved.value = await plexApi.save(changes.value);
      tested.value = undefined;
      url.value = saved.value.url ?? '';
      token.value = undefined;
    }
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Plex</h2></CardTitle>
      <CardDescription>
        After each import, ArrHub asks Plex to scan that folder, so new films and episodes show
        straight away.
      </CardDescription>
    </CardHeader>
    <CardContent v-if="saved" class="flex flex-col gap-5">
      <FieldGroup>
        <Field :data-invalid="attempted && urlProblem !== undefined">
          <FieldLabel for="plex-url">Address</FieldLabel>
          <Input
            id="plex-url"
            v-model="url"
            class="h-11 md:h-9"
            placeholder="http://127.0.0.1:32400"
            inputmode="url"
          />
          <FieldDescription>Leave it empty to stop asking Plex.</FieldDescription>
          <FieldError v-if="attempted && urlProblem">{{ urlProblem }}</FieldError>
        </Field>
        <SecretField
          id="plex-token"
          v-model="token"
          label="Token"
          :saved="saved.hasToken"
          removable
          description="Plex's X-Plex-Token, from Get Info, View XML on any item."
        />
      </FieldGroup>
      <div class="flex flex-wrap gap-2">
        <Button
          class="h-11 md:h-9"
          :disabled="busy !== undefined"
          data-action="save"
          @click="run('save')"
        >
          <Spinner v-if="busy === 'save'" />
          <SaveIcon v-else />
          Save
        </Button>
        <Button
          variant="outline"
          class="h-11 md:h-9"
          :disabled="busy !== undefined"
          data-action="test"
          @click="run('test')"
        >
          <Spinner v-if="busy === 'test'" />
          <PlugZapIcon v-else />
          Test
        </Button>
      </div>
      <template v-if="tested">
        <CheckResultAlert :result="tested" />
        <ul
          v-if="tested.sections.length > 0"
          class="flex flex-col gap-1 text-sm"
          data-testid="sections"
        >
          <li v-for="section in tested.sections" :key="section.id">
            <span class="font-medium">{{ section.title }}</span>
            <span class="text-muted-foreground"> {{ section.folders.join(', ') }}</span>
          </li>
        </ul>
      </template>
    </CardContent>
    <CardContent v-if="failure">
      <p class="text-destructive text-sm" role="alert">{{ failure }}</p>
    </CardContent>
  </Card>
</template>
