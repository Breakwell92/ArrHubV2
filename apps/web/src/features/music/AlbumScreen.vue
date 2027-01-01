<script setup lang="ts">
import type { MediaFileId, QualityProfileId, TitleId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import {
  ChevronLeftIcon,
  DownloadIcon,
  FileAudioIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  SearchXIcon,
  SparklesIcon,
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
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { fileName, formatBytes, formatDate } from '@/features/library/format';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import PosterImage from '@/features/library/PosterImage.vue';
import ReleaseMagnets from '@/features/library/ReleaseMagnets.vue';
import RemoveTitleDialog from '@/features/library/RemoveTitleDialog.vue';
import StatusBadge from '@/features/library/StatusBadge.vue';
import TitleActions from '@/features/library/TitleActions.vue';
import TitleMoreMenu from '@/features/library/TitleMoreMenu.vue';
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';
import { useResource } from '@/stores/_base/resource';
import { profilesFor } from '@/stores/quality-profiles';
import { useAlbumFiles } from './album-files';
import { countOf, formatRunningTime } from './format';
import { useAlbumsStore, useArtistsStore } from './music-store';
import { useMusicPlayer } from './player-store';
import TrackList from './TrackList.vue';
import { albumLength, discsOf, queueOf } from './tracks';
import { canDownload } from '@/stores/session';

/** One album: its tracks, its files, and how it is searched for. */
const props = defineProps<{ titleId: string }>();
const id = computed(() => props.titleId as TitleId);

const title = useResource((signal) => api.library.get({ params: { titleId: id.value }, signal }));
const album = useResource((signal) =>
  api.music.getAlbum({ params: { titleId: id.value }, signal }),
);
title.keepFresh();
album.keepFresh();
watch(id, () => {
  void title.refresh();
  void album.refresh();
});
useServerEvent('import_done', ({ result }) => {
  if (result.titleId === id.value) void title.refresh();
});

const options = useLibraryOptionsStore();
options.keepFresh();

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

const credit = computed(() => album.data.value?.album);
const discs = computed(() =>
  detail.value
    ? discsOf(detail.value.episodes, detail.value.files, album.data.value?.tracks ?? [])
    : [],
);
const albumFiles = useAlbumFiles(detail);
const player = useMusicPlayer();
const queue = computed(() => {
  const value = detail.value;
  if (!value) return undefined;
  return {
    titleId: value.id,
    album: value.title,
    coverUrl: value.posterUrl,
    tracks: queueOf(discs.value, credit.value?.artistCredit),
    loadLinks: albumFiles.loadLinks.value,
  };
});
const isCurrent = computed(() => player.queue?.titleId === id.value);
const playAlbum = () => {
  const first = queue.value?.tracks[0];
  if (isCurrent.value) player.toggle();
  else if (first) playTrack(first.fileId);
};
const playTrack = (fileId: MediaFileId) => {
  if (isCurrent.value && player.track?.fileId === fileId) player.toggle();
  else if (queue.value) player.play(queue.value, fileId, albumFiles.links.value);
};
const unplayable = computed(() =>
  discs.value.some((disc) => disc.tracks.some((track) => track.downloaded && !track.playable)),
);

const facts = computed(() => {
  const value = detail.value;
  if (!value) return [];
  const length = albumLength(discs.value);
  const trackCount = discs.value.reduce((total, disc) => total + disc.tracks.length, 0);
  return [
    value.year === undefined ? undefined : String(value.year),
    credit.value?.primaryType,
    ...(credit.value?.secondaryTypes ?? []),
    trackCount > 0 ? countOf(trackCount, 'track') : undefined,
    length === undefined ? undefined : formatRunningTime(length),
  ].filter((fact) => fact !== undefined);
});

const back = computed(() =>
  credit.value?.artistId
    ? {
        to: `/music/artists/${credit.value.artistId}`,
        label: credit.value.artistCredit ?? 'Artist',
      }
    : { to: '/music?view=albums', label: 'Music' },
);

const artists = useArtistsStore();
const albums = useAlbumsStore();
const saving = shallowRef(false);
const saveError = shallowRef<string>();
const update = async (body: { monitored?: boolean; qualityProfileId?: QualityProfileId }) => {
  saving.value = true;
  saveError.value = undefined;
  try {
    title.set(await api.library.update({ params: { titleId: id.value }, body }));
    albums.stale();
    artists.stale();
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

// Music's own profiles, and the one it has now even if that is for another type.
const profiles = computed(() => {
  const all = options.data?.profiles ?? [];
  const own = profilesFor(all, 'music');
  const current = all.find(({ id: profileId }) => profileId === detail.value?.qualityProfileId);
  return current && !own.includes(current) ? [...own, current] : own;
});

const filesSummary = computed(() => {
  const files = detail.value?.files ?? [];
  const bytes = files.reduce((total, file) => total + file.sizeBytes, 0);
  return `${countOf(files.length, 'file')}, ${formatBytes(bytes)}`;
});

const router = useRouter();
const removing = shallowRef(false);
const onRemoved = () => {
  albums.stale();
  artists.stale();
  void router.replace(back.value.to);
};
const narrow = useMediaQuery('(max-width: 639px)');
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-5 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-6 md:px-8 md:pt-5 md:pb-8"
  >
    <div class="flex items-center justify-between gap-2">
      <Button variant="ghost" as-child class="-ml-2.5 min-w-0 text-muted-foreground">
        <RouterLink :to="back.to">
          <ChevronLeftIcon data-icon="inline-start" />
          <span class="truncate">{{ back.label }}</span>
        </RouterLink>
      </Button>
      <TitleMoreMenu v-if="detail" @remove="removing = true" />
    </div>

    <div v-if="title.state.value === 'loading'" class="flex gap-4" aria-busy="true">
      <Skeleton class="aspect-square w-32 shrink-0 rounded-md md:w-52" />
      <div class="flex flex-1 flex-col gap-3">
        <Skeleton class="h-7 w-2/3" />
        <Skeleton class="h-4 w-1/3" />
      </div>
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">Not in the library</h1>
        <EmptyDescription>This album may have been removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/music?view=albums">Go to music</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="!detail">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This album didn't load</h1>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="title.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section
        class="flex flex-col gap-4 sm:flex-row sm:items-end md:gap-7"
        aria-labelledby="album-name"
      >
        <PosterImage
          :src="detail.posterUrl"
          :alt="`${detail.title} cover`"
          eager
          class="aspect-square w-40 shrink-0 self-center sm:w-44 sm:self-start md:w-56"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <h1 id="album-name" class="text-[22px] leading-tight font-bold md:text-3xl">
              {{ detail.title }}
            </h1>
            <RouterLink
              v-if="credit?.artistId && credit.artistCredit"
              :to="`/music/artists/${credit.artistId}`"
              class="w-fit font-medium text-brand underline-offset-4 hover:underline"
            >
              {{ credit.artistCredit }}
            </RouterLink>
            <p v-else-if="credit?.artistCredit" class="font-medium">{{ credit.artistCredit }}</p>
            <p class="text-sm text-muted-foreground">{{ facts.join(' · ') }}</p>
            <div class="flex flex-wrap gap-1.5">
              <StatusBadge :status="detail.status" />
              <Badge v-if="!detail.monitored" variant="outline">Not monitored</Badge>
            </div>
          </div>
          <TitleActions
            :title="detail"
            :searching
            :stacked="narrow"
            @search-automatically="searchAutomatically"
          >
            <template #default="{ size }">
              <Button
                v-if="queue && queue.tracks.length > 0"
                variant="secondary"
                :size
                @click="playAlbum"
              >
                <component
                  :is="isCurrent && player.playing ? PauseIcon : PlayIcon"
                  data-icon="inline-start"
                />
                {{ isCurrent && player.playing ? 'Pause' : 'Play' }}
              </Button>
              <Button
                v-if="canDownload && detail.files.length > 0"
                variant="outline"
                :size
                :disabled="albumFiles.saving.value"
                title="Saves the whole album to this device, as one ZIP"
                @click="albumFiles.saveAlbum()"
              >
                <DownloadIcon data-icon="inline-start" />
                Download
              </Button>
            </template>
          </TitleActions>
        </div>
      </section>

      <Alert v-if="saveError" variant="destructive" role="alert">
        <AlertTitle>Couldn't save that</AlertTitle>
        <AlertDescription>{{ saveError }}</AlertDescription>
      </Alert>
      <Alert v-if="albumFiles.error.value" variant="destructive" role="alert">
        <AlertTitle>Couldn't download that</AlertTitle>
        <AlertDescription>{{ albumFiles.error.value }}</AlertDescription>
      </Alert>
      <Alert v-if="searching === 'started'" role="status">
        <SparklesIcon />
        <AlertTitle>Searching in the background</AlertTitle>
        <AlertDescription>ArrHub picks a release and grabs it when one fits.</AlertDescription>
      </Alert>

      <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div class="flex min-w-0 flex-col gap-5">
          <section class="flex flex-col gap-2" aria-labelledby="tracks-heading">
            <h2 id="tracks-heading" class="text-lg font-bold">Tracks</h2>
            <p v-if="discs.length === 0" class="text-muted-foreground">No tracks are known yet.</p>
            <TrackList
              v-else
              :discs
              :current="isCurrent ? player.track?.fileId : undefined"
              :playing="player.playing"
              :can-save="canDownload"
              @play="playTrack"
              @save="albumFiles.saveTrack"
            />
            <p v-if="unplayable" class="text-sm text-muted-foreground">
              Browsers can't play some of these files. Download them to listen in another app.
            </p>
          </section>

          <Card size="sm">
            <CardHeader>
              <CardTitle as="h2">Files</CardTitle>
              <CardDescription>
                {{ detail.files.length === 0 ? 'Nothing is downloaded yet.' : filesSummary }}
              </CardDescription>
            </CardHeader>
            <CardContent v-if="detail.files.length > 0" class="flex flex-col gap-3">
              <ul class="flex flex-col divide-y" aria-label="Files">
                <li
                  v-for="file in detail.files"
                  :key="file.id"
                  class="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <FileAudioIcon
                    class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-sm break-all">{{ fileName(file.path) }}</span>
                    <span
                      class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
                    >
                      <Badge v-if="file.quality" variant="secondary">{{ file.quality }}</Badge>
                      <span>{{ formatBytes(file.sizeBytes) }}</span>
                      <span>Added {{ formatDate(file.addedAt) }}</span>
                    </span>
                  </span>
                  <!-- The others are saved from the track list. -->
                  <Button
                    v-if="canDownload && file.episodeIds.length === 0"
                    variant="ghost"
                    size="icon"
                    :aria-label="`Download ${fileName(file.path)}`"
                    :title="`Download ${fileName(file.path)}`"
                    @click="albumFiles.saveTrack(file.id)"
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
                <FieldLabel for="album-monitored">Monitored</FieldLabel>
                <FieldDescription>Look for missing tracks, and for upgrades.</FieldDescription>
              </FieldContent>
              <ToggleSwitch
                id="album-monitored"
                :model-value="detail.monitored"
                :disabled="saving"
                @update:model-value="update({ monitored: $event })"
              />
            </Field>
            <Separator />
            <Field>
              <FieldLabel for="album-quality">Quality profile</FieldLabel>
              <NativeSelect
                id="album-quality"
                class="w-full [&_select]:h-11 md:[&_select]:h-9"
                :model-value="detail.qualityProfileId ?? ''"
                :disabled="saving || profiles.length === 0"
                @update:model-value="update({ qualityProfileId: $event as QualityProfileId })"
              >
                <NativeSelectOption v-if="!detail.qualityProfileId" value="" disabled>
                  Default for music
                </NativeSelectOption>
                <NativeSelectOption
                  v-for="profile in profiles"
                  :key="profile.id"
                  :value="profile.id"
                >
                  {{ profile.name }}
                </NativeSelectOption>
              </NativeSelect>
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
