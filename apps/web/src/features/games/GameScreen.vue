<script setup lang="ts">
import type { GamePlatform, MediaFileId, TitleId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import {
  ChevronLeftIcon,
  DownloadIcon,
  FileIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  SearchXIcon,
  SparklesIcon,
  XIcon,
} from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { saveFile } from '@/features/downloads/links';
import { fileName, formatBytes, formatDate } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import ReleaseMagnets from '@/features/library/ReleaseMagnets.vue';
import RemoveTitleDialog from '@/features/library/RemoveTitleDialog.vue';
import StatusBadge from '@/features/library/StatusBadge.vue';
import TitleMoreMenu from '@/features/library/TitleMoreMenu.vue';
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';
import { useResource } from '@/stores/_base/resource';
import { canDownload } from '@/stores/session';
import AndroidWarning from './AndroidWarning.vue';
import { useGamesStore } from './games-store';
import PlatformBadge from './PlatformBadge.vue';
import {
  allPlatforms,
  platformName,
  platformNames,
  platformStatusLabels,
  withPlatform,
} from './platforms';

/** One game: the platforms it is wanted on, each searched for on its own, and its files. */
const props = defineProps<{ titleId: string }>();
const id = computed(() => props.titleId as TitleId);

const title = useResource((signal) => api.library.get({ params: { titleId: id.value }, signal }));
title.keepFresh();
watch(id, () => void title.refresh());
useServerEvent('import_done', ({ result }) => {
  if (result.titleId === id.value) void title.refresh();
});

const detail = computed(() => title.data.value);
const notFound = computed(
  () => title.error.value instanceof ApiError && title.error.value.status === 404,
);
watch(
  () => detail.value?.title,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
);
const platforms = computed(() => detail.value?.platforms ?? []);
const others = computed(() =>
  allPlatforms.filter((one) => !platforms.value.some(({ platform }) => platform === one)),
);
const wide = useMediaQuery('(min-width: 768px)');

const games = useGamesStore();
const saving = shallowRef(false);
const saveError = shallowRef<string>();
const setPlatforms = async (change: Parameters<typeof withPlatform>[1]) => {
  const next = withPlatform(platforms.value, change);
  if (next.length === 0) {
    saveError.value = 'A game needs a platform. Add another before removing this one.';
    return;
  }
  saving.value = true;
  saveError.value = undefined;
  try {
    title.set(
      await api.games.setPlatforms({ params: { titleId: id.value }, body: { platforms: next } }),
    );
    games.stale();
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : 'Something went wrong';
  } finally {
    saving.value = false;
  }
};
const adding = shallowRef<GamePlatform | ''>('');
const addPlatform = async () => {
  if (adding.value === '') return;
  await setPlatforms({ add: adding.value });
  adding.value = '';
};

const updateMonitored = async (monitored: boolean) => {
  saving.value = true;
  saveError.value = undefined;
  try {
    title.set(await api.library.update({ params: { titleId: id.value }, body: { monitored } }));
    games.stale();
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : 'Something went wrong';
  } finally {
    saving.value = false;
  }
};

const searching = shallowRef<'idle' | 'busy' | 'started'>('idle');
const searchAutomatically = async () => {
  searching.value = 'busy';
  saveError.value = undefined;
  try {
    await api.search.automatic({ body: { titleId: id.value } });
    searching.value = 'started';
  } catch (error) {
    searching.value = 'idle';
    saveError.value = error instanceof Error ? error.message : 'The search did not start';
  }
};

// Saving to this device, one platform at a time: each has its own files, and they are large.
const savable = computed(() =>
  canDownload.value ? platforms.value.filter(({ status }) => status === 'downloaded') : [],
);
const preparing = shallowRef(false);
const downloadError = shallowRef<string>();
const save = async (link: () => Promise<Parameters<typeof saveFile>[0]>) => {
  preparing.value = true;
  downloadError.value = undefined;
  try {
    saveFile(await link());
  } catch (error) {
    downloadError.value = error instanceof Error ? error.message : 'The server did not answer';
  } finally {
    preparing.value = false;
  }
};
const savePlatform = (platform: GamePlatform) =>
  save(() => api.files.createGameDownload({ params: { titleId: id.value, platform } }));
const saveOne = (fileId: MediaFileId) => save(() => api.files.createLinks({ params: { fileId } }));

const filesSummary = computed(() => {
  const files = detail.value?.files ?? [];
  const bytes = files.reduce((total, file) => total + file.sizeBytes, 0);
  return `${String(files.length)} ${files.length === 1 ? 'file' : 'files'}, ${formatBytes(bytes)}`;
});

const router = useRouter();
const removing = shallowRef(false);
const onRemoved = () => {
  games.stale();
  void router.replace('/games');
};
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-5 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-6 md:px-8 md:pt-5 md:pb-8"
  >
    <div class="flex items-center justify-between gap-2">
      <Button variant="ghost" as-child class="-ml-2.5 text-muted-foreground">
        <RouterLink to="/games">
          <ChevronLeftIcon data-icon="inline-start" />
          Games
        </RouterLink>
      </Button>
      <TitleMoreMenu v-if="detail" @remove="removing = true" />
    </div>

    <div v-if="title.state.value === 'loading'" class="flex gap-4" aria-busy="true">
      <Skeleton class="aspect-2/3 w-28 shrink-0 rounded-md md:w-48" />
      <div class="flex flex-1 flex-col gap-3">
        <Skeleton class="h-7 w-2/3" />
        <Skeleton class="h-4 w-1/3" />
      </div>
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">Not in the library</h1>
        <EmptyDescription>This game may have been removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/games">Go to games</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="!detail">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This game didn't load</h1>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="title.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section class="flex gap-4 md:gap-7" aria-labelledby="game-name">
        <PosterImage
          :src="detail.posterUrl"
          :alt="`${detail.title} cover`"
          eager
          class="w-28 shrink-0 self-start sm:w-36 md:w-48"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <h1 id="game-name" class="text-[22px] leading-tight font-bold md:text-3xl">
              {{ detail.title }}
            </h1>
            <p class="text-sm text-muted-foreground">
              {{ [detail.year, 'Game'].filter(Boolean).join(' · ') }}
            </p>
            <div class="flex flex-wrap gap-1.5">
              <StatusBadge :status="detail.status" />
              <Badge v-if="!detail.monitored" variant="outline">Not monitored</Badge>
            </div>
            <div v-if="platforms.length > 0" class="flex flex-wrap gap-1">
              <PlatformBadge v-for="one in platforms" :key="one.platform" :platform="one" full />
            </div>
          </div>
          <p
            v-if="wide && detail.overview"
            class="max-w-prose leading-relaxed text-muted-foreground"
          >
            {{ detail.overview }}
          </p>
        </div>
      </section>

      <div :class="wide ? 'flex flex-wrap gap-2' : 'grid grid-cols-2 gap-2'">
        <Button as-child :size="wide ? 'default' : 'lg'">
          <RouterLink :to="`/games/${detail.id}/search`">
            <SearchIcon data-icon="inline-start" />
            {{ wide ? 'Interactive search' : 'Search' }}
          </RouterLink>
        </Button>
        <Button
          variant="outline"
          :size="wide ? 'default' : 'lg'"
          :disabled="searching !== 'idle'"
          @click="searchAutomatically"
        >
          <SparklesIcon data-icon="inline-start" />
          {{
            searching === 'started' ? 'Searching' : wide ? 'Search automatically' : 'Auto search'
          }}
        </Button>
        <Button
          v-for="{ platform } in savable"
          :key="platform"
          variant="outline"
          :size="wide ? 'default' : 'lg'"
          :disabled="preparing"
          :title="`Saves the ${platformName(platform)} files to this device`"
          @click="savePlatform(platform)"
        >
          <DownloadIcon data-icon="inline-start" />
          {{ savable.length === 1 ? 'Download' : `Download ${platformNames[platform].short}` }}
        </Button>
      </div>
      <p v-if="!wide && detail.overview" class="leading-relaxed text-muted-foreground">
        {{ detail.overview }}
      </p>

      <Alert v-if="saveError" variant="destructive" role="alert">
        <AlertTitle>Couldn't save that</AlertTitle>
        <AlertDescription>{{ saveError }}</AlertDescription>
      </Alert>
      <AndroidWarning v-if="savable.some(({ platform }) => platform === 'android')" />
      <Alert v-if="downloadError" variant="destructive" role="alert">
        <AlertTitle>Couldn't download that</AlertTitle>
        <AlertDescription>{{ downloadError }}</AlertDescription>
      </Alert>
      <Alert v-if="searching === 'started'" role="status">
        <SparklesIcon />
        <AlertTitle>Searching in the background</AlertTitle>
        <AlertDescription>
          ArrHub looks for each wanted platform that has no file yet, and grabs what fits.
        </AlertDescription>
      </Alert>

      <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div class="flex min-w-0 flex-col gap-5">
          <Card size="sm">
            <CardHeader>
              <CardTitle as="h2">Platforms</CardTitle>
              <CardDescription>Each is searched for and downloaded on its own.</CardDescription>
            </CardHeader>
            <CardContent class="flex flex-col gap-4">
              <ul class="flex flex-col divide-y" aria-label="Platforms">
                <li
                  v-for="one in platforms"
                  :key="one.platform"
                  class="flex min-h-11 items-center gap-3 py-2 first:pt-0"
                >
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="font-medium">{{ platformName(one.platform) }}</span>
                    <span class="text-xs text-muted-foreground">
                      {{ platformStatusLabels[one.status] }}
                    </span>
                  </span>
                  <Button
                    as-child
                    variant="ghost"
                    size="icon"
                    class="size-11 md:size-9"
                    :title="`Search for ${platformName(one.platform)}`"
                  >
                    <RouterLink
                      :to="{
                        path: `/games/${detail.id}/search`,
                        query: { platform: one.platform },
                      }"
                      :aria-label="`Search for ${platformName(one.platform)}`"
                    >
                      <SearchIcon />
                    </RouterLink>
                  </Button>
                  <ToggleSwitch
                    :model-value="one.monitored"
                    :disabled="saving"
                    :aria-label="`Monitor ${platformName(one.platform)}`"
                    @update:model-value="
                      setPlatforms({ platform: one.platform, monitored: $event })
                    "
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-11 text-muted-foreground md:size-9"
                    :disabled="saving"
                    :aria-label="`Stop wanting it on ${platformName(one.platform)}`"
                    :title="`Stop wanting it on ${platformName(one.platform)}`"
                    @click="setPlatforms({ remove: one.platform })"
                  >
                    <XIcon />
                  </Button>
                </li>
              </ul>
              <p v-if="platforms.length === 0" class="text-sm text-muted-foreground">
                It isn't wanted on any platform yet.
              </p>
              <form class="flex items-end gap-2" @submit.prevent="addPlatform">
                <Field class="min-w-0 flex-1">
                  <FieldLabel for="game-add-platform">Add a platform</FieldLabel>
                  <NativeSelect
                    id="game-add-platform"
                    v-model="adding"
                    class="w-full [&_select]:h-11 md:[&_select]:h-9"
                  >
                    <NativeSelectOption value="" disabled>Choose one</NativeSelectOption>
                    <NativeSelectOption v-for="one in others" :key="one" :value="one">
                      {{ platformName(one) }}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Button
                  type="submit"
                  variant="outline"
                  class="h-11 md:h-9"
                  :disabled="saving || adding === ''"
                >
                  <PlusIcon data-icon="inline-start" />
                  Add
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle as="h2">Files</CardTitle>
              <CardDescription>
                {{ detail.files.length === 0 ? 'Nothing is downloaded yet.' : filesSummary }}
              </CardDescription>
            </CardHeader>
            <CardContent v-if="detail.files.length > 0" class="flex flex-col gap-3">
              <p
                v-if="canDownload && detail.files.length > 1"
                class="text-xs text-muted-foreground"
              >
                Download saves a platform's files together as one ZIP, which starts again if the
                connection drops. A file saved from this list can carry on.
              </p>
              <ul class="flex flex-col divide-y" aria-label="Files">
                <li
                  v-for="file in detail.files"
                  :key="file.id"
                  class="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <FileIcon
                    class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-sm break-all">{{ fileName(file.path) }}</span>
                    <span class="text-xs break-all text-muted-foreground">{{ file.path }}</span>
                    <span class="text-xs text-muted-foreground">
                      {{ formatBytes(file.sizeBytes) }} · Added {{ formatDate(file.addedAt) }}
                    </span>
                  </span>
                  <Button
                    v-if="canDownload"
                    variant="ghost"
                    size="icon"
                    class="size-11 md:size-9"
                    :disabled="preparing"
                    :aria-label="`Download ${fileName(file.path)}`"
                    :title="`Download ${fileName(file.path)}`"
                    @click="saveOne(file.id)"
                  >
                    <DownloadIcon />
                  </Button>
                </li>
              </ul>
              <ReleaseMagnets :title-id="id" />
            </CardContent>
          </Card>
        </div>

        <Card size="sm">
          <CardHeader>
            <CardTitle as="h2">Settings</CardTitle>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel for="game-monitored">Monitored</FieldLabel>
                <FieldDescription>Look for the platforms that have no file yet.</FieldDescription>
              </FieldContent>
              <ToggleSwitch
                id="game-monitored"
                :model-value="detail.monitored"
                :disabled="saving"
                @update:model-value="updateMonitored"
              />
            </Field>
            <p v-if="detail.rootFolder" class="text-xs break-all text-muted-foreground">
              Folder: {{ detail.rootFolder }}
            </p>
            <p class="text-xs text-faint-foreground">Added {{ formatDate(detail.createdAt) }}</p>
          </CardContent>
        </Card>
      </div>
      <RemoveTitleDialog v-model:open="removing" :title="detail" @removed="onRemoved" />
    </template>
  </div>
</template>
