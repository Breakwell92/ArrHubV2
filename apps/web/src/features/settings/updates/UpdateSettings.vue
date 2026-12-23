<script setup lang="ts">
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CloudDownloadIcon,
  ExternalLinkIcon,
  RotateCwIcon,
} from '@lucide/vue';
import { useTimeoutPoll } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import LoadState from '../_shared/LoadState.vue';
import { problemMessage } from '../_shared/problem';
import InstallDialog from './InstallDialog.vue';
import { useUpdateStore } from './update-store';

const store = useUpdateStore();
store.keepFresh();

const latest = computed(() => store.data?.latest);
const install = computed(() => store.data?.install);
/** The server is away while it is replaced, so a failed request is part of it. */
const restarting = computed(() => store.isInstalling && store.error !== undefined);

const progressText = computed(() => {
  if (restarting.value) return 'ArrHub is restarting';
  if (install.value?.state === 'waiting') return 'Starting the update';
  const version = install.value?.version ?? 'the new version';
  return install.value?.state === 'downloading'
    ? `Downloading ${version}`
    : `Installing ${version}`;
});

// Followed by asking, as live updates stop with the server.
const { resume, pause } = useTimeoutPoll(store.refresh, 2000);
watch(
  () => store.isInstalling,
  (installing) => {
    if (installing) resume();
    else pause();
  },
  { immediate: true },
);

const busy = shallowRef<'check' | 'install'>();
const failure = shallowRef<string>();
const run = async (name: 'check' | 'install', action: () => Promise<void>) => {
  busy.value = name;
  failure.value = undefined;
  try {
    await action();
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};
const asking = shallowRef(false);
</script>

<template>
  <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
    <Card v-if="store.data">
      <CardHeader>
        <CardTitle><h2>Updates</h2></CardTitle>
        <CardDescription>
          This server runs ArrHub {{ store.data.version }}.
          <template v-if="store.data.checkedAt">
            Last checked
            <time :datetime="store.data.checkedAt" :title="formatDateTime(store.data.checkedAt)">
              {{ formatAgo(store.data.checkedAt) }}</time>.
          </template>
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-4">
        <Alert v-if="store.isInstalling" role="status" data-testid="update-progress">
          <Spinner />
          <AlertTitle>{{ progressText }}</AlertTitle>
          <AlertDescription>This takes a few minutes. You can leave this screen.</AlertDescription>
        </Alert>
        <template v-else>
          <Alert
            v-if="install?.state === 'failed'"
            variant="destructive"
            data-testid="update-failed"
          >
            <CircleAlertIcon />
            <AlertTitle>The last update didn't work</AlertTitle>
            <AlertDescription v-if="install.message">{{ install.message }}</AlertDescription>
          </Alert>

          <div v-if="store.data.available && latest" class="flex flex-col gap-1" data-available>
            <p class="flex items-center gap-2 font-medium">
              <CloudDownloadIcon class="size-4.5 text-brand" aria-hidden="true" />
              {{ latest.version }} is out
            </p>
            <p class="text-sm text-muted-foreground">
              Released
              <time :datetime="latest.publishedAt" :title="formatDateTime(latest.publishedAt)">
                {{ formatAgo(latest.publishedAt) }}</time>.
              <a
                :href="latest.notesUrl"
                target="_blank"
                rel="noopener"
                class="inline-flex items-center gap-1 text-brand underline-offset-4 hover:underline"
              >
                What's new
                <ExternalLinkIcon class="size-3.5" aria-hidden="true" />
              </a>
            </p>
          </div>
          <p v-else-if="latest" class="flex items-center gap-2 text-sm" data-current>
            <CircleCheckIcon class="size-4.5 text-brand" aria-hidden="true" />
            Up to date. The latest release is {{ latest.version }}.
          </p>
          <p v-else class="text-sm text-muted-foreground">Not checked for a newer version yet.</p>

          <p v-if="!store.data.installer.ok" class="text-sm break-words text-muted-foreground">
            {{ store.data.installer.message }}
          </p>
        </template>

        <p v-if="store.data.checkError" class="text-sm text-destructive">
          The last check failed: {{ store.data.checkError }}.
        </p>
        <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

        <div v-if="!store.isInstalling" class="flex flex-wrap gap-3">
          <Button
            v-if="store.data.available && store.data.installer.ok"
            class="h-11 md:h-9"
            :disabled="busy !== undefined"
            @click="asking = true"
          >
            <Spinner v-if="busy === 'install'" data-icon="inline-start" />
            <CloudDownloadIcon v-else data-icon="inline-start" />
            Update now
          </Button>
          <Button
            variant="outline"
            class="h-11 md:h-9"
            :disabled="busy !== undefined"
            @click="run('check', store.check)"
          >
            <Spinner v-if="busy === 'check'" data-icon="inline-start" />
            <RotateCwIcon v-else data-icon="inline-start" />
            Check for updates
          </Button>
        </div>
      </CardContent>
      <InstallDialog
        v-if="latest"
        v-model:open="asking"
        :version="latest.version"
        @confirm="run('install', store.install)"
      />
    </Card>
  </LoadState>
</template>
