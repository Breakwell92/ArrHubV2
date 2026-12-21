<script setup lang="ts">
import type { MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import {
  CircleAlertIcon,
  DownloadIcon,
  FileWarningIcon,
  RotateCwIcon,
  SearchXIcon,
} from '@lucide/vue';
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import AwayFromHomeNote from '@/features/downloads/AwayFromHomeNote.vue';
import DetailPage from '@/features/downloads/DetailPage.vue';
import { useFileLinks } from '@/features/downloads/file-links';
import { isExpired } from '@/features/downloads/links';
import SaveFileButton from '@/features/downloads/SaveFileButton.vue';
import { formatBytes } from '@/features/library/format';
import { useMediaInfo } from './media-info';
import OpenInVlc from './OpenInVlc.vue';
import { useSidecarSubtitles } from './sidecar-subtitles';
import {
  canShowSubtitles,
  canSwitchAudio,
  selectAudio,
  selectSidecar,
  selectSubtitles,
} from './tracks';
import TrackPicker from './TrackPicker.vue';

/** Plays a film or an episode in the browser, straight from the server, with Range requests. */
const props = defineProps<{ fileId: string }>();
const id = computed(() => props.fileId as MediaFileId);

const links = useFileLinks(id);
const media = useMediaInfo(id);
const sidecars = useSidecarSubtitles(id);
// Asked for once: new links mean a new address, and changing it would restart the video.
const load = () => Promise.all([links.refresh(), media.refresh()]);
void load();

const src = shallowRef<string>();
const tryAnyway = shallowRef(false);
const playError = shallowRef(false);
watch(id, () => {
  src.value = undefined;
  sidecar.value = undefined;
  tryAnyway.value = false;
  playError.value = false;
  void load();
});
watch(
  () => links.data.value?.streamUrl,
  (url) => {
    src.value ??= url;
  },
);

watch(
  () => links.data.value?.fileName,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
);

const info = computed(() =>
  media.state.value.kind === 'ready' ? media.state.value.info : undefined,
);
const notPlayableReason = computed(() => info.value?.notPlayableReason);
const downloadOnly = computed(() => notPlayableReason.value !== undefined && !tryAnyway.value);
const notFound = computed(
  () => links.error.value instanceof ApiError && links.error.value.status === 404,
);

const video = useTemplateRef<HTMLVideoElement>('video');
const audio = shallowRef(0);
const subtitles = shallowRef(-1);
const sidecar = shallowRef<string>();
const audioSwitchable = shallowRef(false);
const subtitlesShowable = shallowRef(false);
let resumeAt: number | undefined;

const onLoadedMetadata = () => {
  const element = video.value;
  if (!element) return;
  audioSwitchable.value = canSwitchAudio(element, info.value?.audio.length ?? 0);
  subtitlesShowable.value = canShowSubtitles(element, info.value?.subtitles.length ?? 0);
  if (audioSwitchable.value) selectAudio(element, audio.value);
  if (subtitlesShowable.value)
    selectSubtitles(element, subtitles.value < 0 ? undefined : subtitles.value);
  if (resumeAt !== undefined) {
    element.currentTime = resumeAt;
    resumeAt = undefined;
    void element.play().catch(() => undefined);
  }
};

watch(audio, (position) => {
  if (video.value && audioSwitchable.value) selectAudio(video.value, position);
});
watch(subtitles, (position) => {
  if (video.value && subtitlesShowable.value) {
    selectSubtitles(video.value, position < 0 ? undefined : position);
  }
});

// A file without English audio starts with English subtitles from beside it, if there are any.
watch([() => sidecars.tracks.value, info], ([tracks, current]) => {
  if (sidecar.value !== undefined || subtitles.value >= 0 || !current) return;
  if (current.audio.some(({ language }) => language?.split('-')[0] === 'en')) return;
  sidecar.value = tracks.find(({ language }) => language?.split('-')[0] === 'en')?.fileName;
});
// After the render, so a new `<track>` is there to switch on.
watch(
  [sidecar, () => sidecars.tracks.value],
  ([name]) => {
    if (video.value) selectSidecar(video.value, name);
  },
  { flush: 'post' },
);

/** Links run out after a few hours. Ask for new ones and carry on from the same place. */
const onError = async () => {
  const element = video.value;
  const current = links.data.value;
  if (element && current && isExpired(current)) {
    resumeAt = element.currentTime;
    const renewed = await links.renew();
    if (renewed) {
      src.value = renewed.streamUrl;
      return;
    }
  }
  playError.value = true;
};
</script>

<template>
  <DetailPage :title="links.data.value?.fileName ?? 'Play'" class="max-w-6xl">
    <div
      v-if="links.state.value === 'loading' || media.state.value.kind === 'loading'"
      class="flex flex-col gap-3"
      aria-busy="true"
    >
      <Skeleton class="aspect-video w-full rounded-lg" />
      <Skeleton class="h-16 w-full" />
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">This file isn't in the library</h2>
        <EmptyDescription>It may have been replaced by a better copy, or removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/library">Go to the library</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="!links.data.value">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">The file didn't load</h2>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="load()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <Card v-if="downloadOnly" size="sm" data-testid="download-only">
        <CardHeader>
          <CardTitle as="h2" class="flex items-center gap-2">
            <FileWarningIcon class="size-4 text-warning" aria-hidden="true" />
            Download only
          </CardTitle>
          <CardDescription>
            Browsers can't play this file: {{ notPlayableReason }}. Open it in VLC, which plays it
            with every audio track and subtitle, or save it to this device.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <OpenInVlc :links="links.data.value" :renew="links.renew" variant="default" />
          <div class="flex flex-col gap-2 sm:flex-row">
            <SaveFileButton
              :links="links.data.value"
              :renew="links.renew"
              :label="`Save to this device (${formatBytes(links.data.value.sizeBytes)})`"
              variant="outline"
              class="h-11 md:h-9"
            />
            <Button variant="ghost" class="h-11 md:h-9" @click="tryAnyway = true">
              Try playing anyway
            </Button>
          </div>
        </CardContent>
      </Card>

      <template v-else>
        <!-- The browser plays straight from the stream link, asking for parts with Range. -->
        <video
          ref="video"
          :src
          controls
          playsinline
          preload="metadata"
          class="aspect-video max-h-[70dvh] w-full rounded-lg bg-black"
          data-testid="player"
          @loadedmetadata="onLoadedMetadata"
          @error="onError"
        >
          <track
            v-for="track in sidecars.tracks.value"
            :key="track.fileName"
            kind="subtitles"
            :src="track.src"
            :srclang="track.language"
            :label="track.label"
            :data-file-name="track.fileName"
          />
        </video>

        <Alert v-if="playError" variant="destructive" role="alert">
          <CircleAlertIcon />
          <AlertTitle>This browser couldn't play the file</AlertTitle>
          <AlertDescription> Open it in VLC below, or save it to this device. </AlertDescription>
        </Alert>

        <Alert v-if="media.state.value.kind === 'no-ffprobe'" role="status">
          <CircleAlertIcon />
          <AlertTitle>No track details</AlertTitle>
          <AlertDescription>
            ffprobe isn't installed on the server, so ArrHub can't list the audio and subtitle
            tracks or tell if a browser can play the file. It may still play.
          </AlertDescription>
        </Alert>
        <Alert v-else-if="media.state.value.kind === 'unreadable'" role="status">
          <CircleAlertIcon />
          <AlertTitle>ArrHub couldn't read this file</AlertTitle>
          <AlertDescription>It may be damaged. It may still play.</AlertDescription>
        </Alert>
        <Alert v-else-if="media.state.value.kind === 'failed'" role="status">
          <CircleAlertIcon />
          <AlertTitle>Track details didn't load</AlertTitle>
          <AlertDescription>The file may still play.</AlertDescription>
        </Alert>

        <TrackPicker
          v-if="info"
          v-model:audio="audio"
          v-model:subtitles="subtitles"
          v-model:sidecar="sidecar"
          :sidecars="sidecars.tracks.value"
          :info
          :audio-switchable
          :subtitles-showable
        />

        <OpenInVlc :links="links.data.value" :renew="links.renew">
          <Button as-child variant="outline" class="h-11 md:h-9">
            <RouterLink :to="`/download/${links.data.value.id}`">
              <DownloadIcon data-icon="inline-start" aria-hidden="true" />
              Download
            </RouterLink>
          </Button>
        </OpenInVlc>
      </template>

      <AwayFromHomeNote
        :size-bytes="downloadOnly ? links.data.value.sizeBytes : undefined"
        :saving="downloadOnly"
      />
    </template>
  </DetailPage>
</template>
