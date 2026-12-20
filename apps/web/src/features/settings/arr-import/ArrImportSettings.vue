<script setup lang="ts">
import { DownloadIcon, EyeIcon, ShieldCheckIcon } from '@lucide/vue';
import { computed, reactive, shallowRef, watch } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import ToggleSwitch from '../_shared/SettingsSwitch.vue';
import { isWebAddress, problemMessage } from '../_shared/problem';
import {
  type ArrApp,
  arrAppNames,
  arrApps,
  type ArrConnection,
  arrImportApi,
  type ArrImportPreview,
  type ArrImportResult,
  countToAdd,
} from './arr-import-api';
import PreviewSection from './PreviewSection.vue';

const placeholders: Record<ArrApp, string> = {
  radarr: 'http://192.168.1.10:7878',
  sonarr: 'http://192.168.1.10:8989',
  prowlarr: 'http://192.168.1.10:9696',
};

const apps = reactive(
  Object.fromEntries(
    arrApps.map((app) => [app, { included: app !== 'prowlarr', baseUrl: '', apiKey: '' }]),
  ) as Record<ArrApp, { included: boolean; baseUrl: string; apiKey: string }>,
);

const attempted = shallowRef(false);
const problemsOf = (app: ArrApp) => {
  const { included, baseUrl, apiKey } = apps[app];
  if (!included) return {};
  return {
    ...(!isWebAddress(baseUrl.trim()) && { baseUrl: 'Give an http or https address.' }),
    ...(apiKey.trim() === '' && {
      apiKey: `Give the API key, from ${arrAppNames[app]}'s Settings, General.`,
    }),
  };
};
const connections = computed<ArrConnection[]>(() =>
  arrApps
    .filter((app) => apps[app].included)
    .map((app) => ({ app, baseUrl: apps[app].baseUrl.trim(), apiKey: apps[app].apiKey.trim() })),
);
const invalid = computed(
  () =>
    connections.value.length === 0 ||
    arrApps.some((app) => Object.keys(problemsOf(app)).length > 0),
);

const preview = shallowRef<ArrImportPreview>();
const result = shallowRef<ArrImportResult>();
const failure = shallowRef<string>();
const running = shallowRef<'dry-run' | 'import'>();

// A dry run only stands for the apps it read.
watch(
  () => JSON.stringify(connections.value),
  () => {
    preview.value = undefined;
  },
);

const messageOf = (reason: unknown) =>
  reason instanceof Error && reason.name === 'ImportNotAvailableError'
    ? reason.message
    : problemMessage(reason);

const dryRun = async () => {
  attempted.value = true;
  if (invalid.value) return;
  running.value = 'dry-run';
  failure.value = undefined;
  result.value = undefined;
  try {
    preview.value = await arrImportApi.dryRun(connections.value);
  } catch (reason) {
    failure.value = messageOf(reason);
  } finally {
    running.value = undefined;
  }
};

const toAdd = computed(() => (preview.value ? countToAdd(preview.value) : 0));
const sourcesOk = computed(() => preview.value?.sources.every(({ ok }) => ok) ?? false);

const runImport = async () => {
  if (!preview.value || toAdd.value === 0) return;
  running.value = 'import';
  failure.value = undefined;
  try {
    result.value = await arrImportApi.run(connections.value);
    preview.value = undefined;
  } catch (reason) {
    failure.value = messageOf(reason);
  } finally {
    running.value = undefined;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <div class="flex flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle><h2>Import from *arr apps</h2></CardTitle>
        <CardDescription>
          Bring titles, indexers, quality profiles and folders over from Radarr, Sonarr and
          Prowlarr.
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-5">
        <Alert class="border-brand/40">
          <ShieldCheckIcon class="text-brand" />
          <AlertTitle>Read only</AlertTitle>
          <AlertDescription>
            ArrHub only reads from these apps and never changes them. The keys are used for this
            import and not saved. A dry run comes first, so you see what would be imported.
          </AlertDescription>
        </Alert>

        <form class="flex flex-col gap-5" novalidate @submit.prevent="dryRun">
          <FieldSet v-for="app in arrApps" :key="app" :data-app="app">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLegend variant="label" class="mb-0">
                  <label :for="`import-${app}`">{{ arrAppNames[app] }}</label>
                </FieldLegend>
              </FieldContent>
              <ToggleSwitch :id="`import-${app}`" v-model="apps[app].included" />
            </Field>
            <FieldGroup v-if="apps[app].included" class="gap-3">
              <Field :data-invalid="(attempted && !!problemsOf(app).baseUrl) || undefined">
                <FieldLabel :for="`import-${app}-url`">Address</FieldLabel>
                <Input
                  :id="`import-${app}-url`"
                  v-model="apps[app].baseUrl"
                  type="url"
                  inputmode="url"
                  spellcheck="false"
                  :placeholder="placeholders[app]"
                  :class="inputClass"
                  :aria-invalid="(attempted && !!problemsOf(app).baseUrl) || undefined"
                />
                <FieldError v-if="attempted && problemsOf(app).baseUrl">
                  {{ problemsOf(app).baseUrl }}
                </FieldError>
              </Field>
              <Field :data-invalid="(attempted && !!problemsOf(app).apiKey) || undefined">
                <FieldLabel :for="`import-${app}-key`">API key</FieldLabel>
                <Input
                  :id="`import-${app}-key`"
                  v-model="apps[app].apiKey"
                  type="password"
                  autocomplete="off"
                  spellcheck="false"
                  :class="inputClass"
                  :aria-invalid="(attempted && !!problemsOf(app).apiKey) || undefined"
                />
                <FieldError v-if="attempted && problemsOf(app).apiKey">
                  {{ problemsOf(app).apiKey }}
                </FieldError>
              </Field>
            </FieldGroup>
          </FieldSet>
          <p
            v-if="attempted && connections.length === 0"
            role="alert"
            class="text-sm text-destructive"
          >
            Turn on at least one app.
          </p>
          <Button
            type="submit"
            variant="outline"
            class="w-fit"
            :class="inputClass"
            :disabled="!!running"
          >
            <Spinner v-if="running === 'dry-run'" data-icon="inline-start" />
            <EyeIcon v-else data-icon="inline-start" />
            Dry run
          </Button>
        </form>

        <Alert v-if="failure" variant="destructive" role="alert">
          <AlertDescription>{{ failure }}</AlertDescription>
        </Alert>
        <Alert v-if="result" role="status" class="border-brand/40">
          <AlertTitle>Imported</AlertTitle>
          <AlertDescription>
            {{ result.added.titles }} titles, {{ result.added.indexers }} indexers,
            {{ result.added.qualityProfiles }} quality profiles and
            {{ result.added.mediaFolders }} folders.
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>

    <Card v-if="preview" data-testid="import-preview">
      <CardHeader>
        <CardTitle><h2>What would be imported</h2></CardTitle>
        <CardDescription>
          Nothing has changed yet. {{ toAdd }} {{ toAdd === 1 ? 'thing' : 'things' }} would be
          added.
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-4">
        <ul class="flex flex-col gap-1 text-sm">
          <li v-for="source in preview.sources" :key="source.app">
            <span class="font-medium">{{ arrAppNames[source.app] }}:</span>
            <span :class="source.ok ? 'text-muted-foreground' : 'text-destructive'">
              {{ source.message ?? (source.ok ? 'Read' : 'Could not be read') }}
            </span>
          </li>
        </ul>
        <PreviewSection title="Titles" :items="preview.titles" />
        <PreviewSection title="Indexers" :items="preview.indexers" />
        <PreviewSection title="Quality profiles" :items="preview.qualityProfiles" />
        <PreviewSection title="Media folders" :items="preview.mediaFolders" />
        <p v-if="!sourcesOk" class="text-sm text-warning">
          Some apps could not be read. Importing brings over only what was read.
        </p>
        <Button
          class="w-fit"
          :class="inputClass"
          :disabled="!!running || toAdd === 0"
          @click="runImport"
        >
          <Spinner v-if="running === 'import'" data-icon="inline-start" />
          <DownloadIcon v-else data-icon="inline-start" />
          Import {{ toAdd }} {{ toAdd === 1 ? 'thing' : 'things' }}
        </Button>
      </CardContent>
    </Card>
  </div>
</template>
