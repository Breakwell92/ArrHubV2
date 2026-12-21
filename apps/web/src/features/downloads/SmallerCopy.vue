<script setup lang="ts">
import type { CopyHeight, MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { ShrinkIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { formatBytes } from '@/features/library/format';
import { audioLabel, subtitleLabel } from '@/features/player/tracks';
import { useResource } from '@/stores/_base/resource';
import CopyRow from './CopyRow.vue';
import { useFileCopies } from './file-copies';

/**
 * Offers a smaller copy of a file for a phone, H.264 at 720p or 1080p, made on the server. The
 * original stays as it is, and the screen still offers it.
 */
const props = defineProps<{ fileId: MediaFileId; originalBytes: number }>();
const emit = defineEmits<{ saved: [] }>();

const copies = useFileCopies(() => props.fileId);
copies.keepFresh();
const info = useResource((signal) => api.files.info({ params: { fileId: props.fileId }, signal }));
info.keepFresh();

const chosenHeight = shallowRef<CopyHeight>(720);
const chosenAudio = shallowRef<string>();
const chosenSubtitles = shallowRef('none');
const audio = computed(() => chosenAudio.value ?? String(info.data.value?.audio[0]?.index ?? ''));

const estimates = computed(() => copies.data.value?.estimates ?? []);
const list = computed(() => copies.data.value?.copies ?? []);

const pictureCodecs = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub']);
const burned = computed(() => {
  const track = info.data.value?.subtitles.find(
    ({ index }) => String(index) === chosenSubtitles.value,
  );
  return track !== undefined && pictureCodecs.has(track.codec);
});

const unavailable = computed(() => {
  const error = copies.error.value ?? info.error.value;
  if (copies.data.value && info.data.value) return undefined;
  if (!(error instanceof ApiError)) return error && "Smaller copies didn't load";
  if (error.status === 503) return 'Smaller copies need ffmpeg on the server';
  return error.status === 422 ? "The server can't read this file's tracks" : error.problem.title;
});

const chooseHeight = (value: unknown) => {
  const height = estimates.value.find((estimate) => String(estimate.height) === value)?.height;
  if (height) chosenHeight.value = height;
};

const make = () =>
  copies.start({
    height: chosenHeight.value,
    audioTrack: Number(audio.value),
    ...(chosenSubtitles.value !== 'none' && { subtitleTrack: Number(chosenSubtitles.value) }),
  });
</script>

<template>
  <Card size="sm" data-testid="smaller-copy">
    <CardContent class="flex flex-col gap-4">
      <div class="flex min-w-0 items-start gap-3">
        <ShrinkIcon class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="font-medium">Or save a smaller copy</h2>
          <p class="text-sm text-muted-foreground">
            So a big file doesn't fill your phone. The server makes an MP4 that plays anywhere, with
            stereo sound. The original stays as it is.
          </p>
        </div>
      </div>

      <p v-if="unavailable" class="text-sm text-muted-foreground" data-testid="copy-unavailable">
        {{ unavailable }}
      </p>

      <div
        v-else-if="!copies.data.value || !info.data.value"
        class="flex flex-col gap-3"
        aria-busy="true"
      >
        <Skeleton class="h-10 w-full" />
        <Skeleton class="h-10 w-full" />
      </div>

      <template v-else>
        <Field>
          <FieldLabel>Size</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            :spacing="2"
            aria-label="Size"
            class="flex-wrap"
            :model-value="String(chosenHeight)"
            @update:model-value="chooseHeight"
          >
            <ToggleGroupItem
              v-for="estimate in estimates"
              :key="estimate.height"
              :value="String(estimate.height)"
              class="h-11 sm:h-9"
              :data-height="estimate.height"
            >
              {{ estimate.height }}p, about {{ formatBytes(estimate.estimatedSizeBytes) }}
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            Sizes are estimates. The original is {{ formatBytes(originalBytes) }}.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel for="copy-audio">Sound</FieldLabel>
          <NativeSelect
            id="copy-audio"
            :model-value="audio"
            class="w-full"
            @update:model-value="chosenAudio = String($event)"
          >
            <NativeSelectOption
              v-for="(track, position) in info.data.value.audio"
              :key="track.index"
              :value="String(track.index)"
            >
              {{ audioLabel(track, position) }}
            </NativeSelectOption>
          </NativeSelect>
        </Field>

        <Field v-if="info.data.value.subtitles.length > 0">
          <FieldLabel for="copy-subtitles">Subtitles</FieldLabel>
          <NativeSelect id="copy-subtitles" v-model="chosenSubtitles" class="w-full">
            <NativeSelectOption value="none">None</NativeSelectOption>
            <NativeSelectOption
              v-for="(track, position) in info.data.value.subtitles"
              :key="track.index"
              :value="String(track.index)"
            >
              {{ subtitleLabel(track, position) }}
            </NativeSelectOption>
          </NativeSelect>
          <FieldDescription v-if="burned">
            These subtitles are pictures, so they are burned into the copy and can't be turned off.
          </FieldDescription>
        </Field>

        <Button
          variant="secondary"
          size="lg"
          class="h-11 sm:h-10 sm:self-start"
          :disabled="copies.starting.value || audio === ''"
          @click="make"
        >
          Make a {{ chosenHeight }}p copy
        </Button>

        <Alert v-if="copies.startError.value" variant="destructive" role="alert">
          <AlertDescription>{{ copies.startError.value }}</AlertDescription>
        </Alert>
      </template>

      <ul v-if="list.length > 0" class="flex flex-col gap-2" aria-label="Smaller copies">
        <CopyRow
          v-for="copy in list"
          :key="copy.id"
          :copy
          :renew="() => copies.renew(copy)"
          @cancel="copies.cancel(copy)"
          @saved="emit('saved')"
        />
      </ul>
    </CardContent>
  </Card>
</template>
