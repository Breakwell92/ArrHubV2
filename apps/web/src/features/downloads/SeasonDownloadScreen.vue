<script setup lang="ts">
import {
  CircleCheckIcon,
  CircleDashedIcon,
  DownloadIcon,
  MonitorPlayIcon,
  PauseIcon,
  RotateCcwIcon,
  RotateCwIcon,
} from '@lucide/vue';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBytes } from '@/features/library/format';
import {
  absoluteUrl,
  detectPlatform,
  m3uPlaylist,
  type Platform,
  saveTextFile,
} from '@/features/player/vlc';
import ProgressBar from '@/features/queue/ProgressBar.vue';
import AwayFromHomeNote from './AwayFromHomeNote.vue';
import DetailPage from './DetailPage.vue';
import { isExpired } from './links';
import { useSeasonDownload } from './season-download';

/**
 * Saves a season, one episode after another. Each file goes to the browser's download manager,
 * which shows its progress and resumes it; this page counts the files it has handed over.
 */
const props = defineProps<{ seasonId: string; gapMs?: number; platform?: Platform }>();
const route = useRoute();
const name = computed(() => {
  const value = route.query['name'];
  return typeof value === 'string' && value ? value : 'a season';
});

const season = useSeasonDownload({
  load: async () => {
    const { files } = await api.files.createSeasonLinks({
      params: { seasonId: props.seasonId },
    });
    return files;
  },
  storageKey: `arrhub:season-download:${props.seasonId}`,
  ...(props.gapMs !== undefined && { gapMs: props.gapMs }),
});
void season.refresh();

const { files, started, total, totalBytes, startedCount, loading, running, done, error } = season;
// A computer has no link that opens VLC, so it gets one playlist of the whole season. A phone
// opens each episode in VLC from its player.
const desktop = computed(() => (props.platform ?? detectPlatform()) === 'desktop');
const playInVlc = async () => {
  if (files.value.some((file) => isExpired(file))) await season.refresh();
  if (files.value.length === 0) return;
  const entries = files.value.map((file) => ({
    name: file.fileName,
    url: absoluteUrl(file.streamUrl),
  }));
  saveTextFile(`${name.value === 'a season' ? 'Season' : name.value}.m3u`, m3uPlaylist(entries));
};

const progressText = computed(() => {
  if (done.value) return `All ${String(total.value)} files started`;
  if (startedCount.value === 0) return `${String(total.value)} files, none started yet`;
  return `File ${String(startedCount.value)} of ${String(total.value)} started`;
});
</script>

<template>
  <DetailPage :title="`Save ${name} to this device`">
    <div v-if="loading && files.length === 0" class="flex flex-col gap-3" aria-busy="true">
      <Skeleton class="h-20 w-full" />
      <Skeleton class="h-40 w-full" />
    </div>

    <Empty v-else-if="files.length === 0 && error">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">The season's links didn't load</h2>
        <EmptyDescription>{{ error }}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="season.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="files.length === 0">
      <EmptyHeader>
        <EmptyMedia variant="icon"><CircleDashedIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">Nothing to save</h2>
        <EmptyDescription>No episode of this season is downloaded yet.</EmptyDescription>
      </EmptyHeader>
    </Empty>

    <template v-else>
      <Card size="sm">
        <CardContent class="flex flex-col gap-3">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span class="font-medium" role="status" data-testid="season-progress">
              {{ progressText }}
            </span>
            <span class="text-sm text-muted-foreground">
              {{ formatBytes(totalBytes) }} in all
            </span>
          </div>
          <ProgressBar
            :progress="total === 0 ? 0 : startedCount / total"
            tone="brand"
            label="Files started"
          />
          <div class="flex flex-col gap-2 sm:flex-row">
            <Button v-if="running" variant="outline" class="h-11 sm:h-9" @click="season.stop()">
              <PauseIcon data-icon="inline-start" aria-hidden="true" />
              Pause
            </Button>
            <Button v-else-if="!done" class="h-11 sm:h-9" @click="season.start()">
              <DownloadIcon data-icon="inline-start" aria-hidden="true" />
              {{ startedCount === 0 ? `Save all ${total} episodes` : 'Carry on' }}
            </Button>
            <Button
              v-if="desktop"
              variant="outline"
              class="h-11 sm:h-9"
              title="Saves a playlist of every episode, in order, that VLC opens"
              @click="playInVlc"
            >
              <MonitorPlayIcon data-icon="inline-start" aria-hidden="true" />
              Play season in VLC
            </Button>
            <Button
              v-if="startedCount > 0 && !running"
              variant="ghost"
              class="h-11 sm:h-9"
              @click="season.reset()"
            >
              <RotateCcwIcon data-icon="inline-start" aria-hidden="true" />
              Start again
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            ArrHub hands your browser one file every few seconds. The browser may then fetch more
            than one at a time.
            <template v-if="desktop">
              Play season in VLC streams instead, from a playlist whose links work for a few hours.
            </template>
          </p>
        </CardContent>
      </Card>

      <Alert v-if="error" variant="destructive" role="alert">
        <AlertTitle>Stopped</AlertTitle>
        <AlertDescription>{{ error }}. Carry on when you're connected again.</AlertDescription>
      </Alert>

      <ol class="flex flex-col divide-y rounded-lg border bg-card" aria-label="Episodes">
        <li
          v-for="file in files"
          :key="file.id"
          class="flex items-center gap-3 py-2 pr-2 pl-3"
          data-season-file
        >
          <CircleCheckIcon
            v-if="started.includes(file.id)"
            class="size-4 shrink-0 text-brand"
            aria-label="Started"
          />
          <CircleDashedIcon
            v-else
            class="size-4 shrink-0 text-muted-foreground"
            aria-label="Not started"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="text-sm break-all">{{ file.fileName }}</span>
            <span class="text-xs text-muted-foreground">{{ formatBytes(file.sizeBytes) }}</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            :aria-label="`Save ${file.fileName}`"
            :title="`Save ${file.fileName}`"
            @click="season.saveOne(file.id)"
          >
            <DownloadIcon />
          </Button>
        </li>
      </ol>

      <AwayFromHomeNote :size-bytes="totalBytes" saving />
    </template>
  </DetailPage>
</template>
