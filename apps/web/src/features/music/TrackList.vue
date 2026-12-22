<script setup lang="ts">
import type { MediaFileId } from '@arrhub/contracts';
import {
  CircleCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  DownloadIcon,
  PauseIcon,
  PlayIcon,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { formatLength } from './format';
import type { Disc, TrackRow } from './tracks';

/** An album's tracks, by disc when there is more than one. Tapping a downloaded one plays it. */
const props = defineProps<{
  discs: Disc[];
  /** The file in the player, when it is one of these. */
  current?: MediaFileId | undefined;
  playing?: boolean;
  /** Whether they may save files to their device. */
  canSave?: boolean;
}>();
const emit = defineEmits<{ play: [fileId: MediaFileId]; save: [fileId: MediaFileId] }>();

const isCurrent = ({ fileId }: TrackRow) => fileId !== undefined && fileId === props.current;
const onPlay = ({ fileId }: TrackRow) => {
  if (fileId) emit('play', fileId);
};
const onSave = ({ fileId }: TrackRow) => {
  if (fileId) emit('save', fileId);
};

const stateOf = ({ downloaded, monitored }: TrackRow) =>
  downloaded
    ? { label: 'Downloaded', icon: CircleCheckIcon, class: 'fill-brand text-background' }
    : monitored
      ? { label: 'Wanted', icon: ClockIcon, class: 'text-warning' }
      : { label: 'Not monitored', icon: CircleDashedIcon, class: 'text-faint-foreground' };
</script>

<template>
  <div class="flex flex-col gap-4">
    <section v-for="disc in discs" :key="disc.number" class="flex flex-col">
      <h3
        v-if="discs.length > 1"
        class="pb-1 text-xs font-bold tracking-wider text-faint-foreground uppercase"
      >
        Disc {{ disc.number }}
      </h3>
      <ol class="flex flex-col" :aria-label="discs.length > 1 ? `Disc ${disc.number}` : 'Tracks'">
        <li
          v-for="track in disc.tracks"
          :key="track.episodeId"
          class="flex min-h-11 items-center gap-3 border-b py-2 last:border-b-0"
        >
          <component
            :is="track.playable ? 'button' : 'div'"
            class="group -my-2 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            v-bind="
              track.playable && {
                type: 'button',
                'aria-label': `${isCurrent(track) && playing ? 'Pause' : 'Play'} ${track.name}`,
              }
            "
            :aria-current="isCurrent(track) || undefined"
            @click="track.playable && onPlay(track)"
          >
            <span class="flex w-6 shrink-0 justify-end text-sm text-muted-foreground tabular-nums">
              <component
                :is="playing ? PauseIcon : PlayIcon"
                v-if="isCurrent(track)"
                class="size-4 fill-brand text-brand"
                aria-hidden="true"
              />
              <template v-else>
                <span :class="track.playable && 'group-hover:hidden'">{{ track.number }}</span>
                <PlayIcon
                  v-if="track.playable"
                  class="hidden size-4 fill-current group-hover:block"
                  aria-hidden="true"
                />
              </template>
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate" :class="isCurrent(track) && 'font-medium text-brand'">
                {{ track.name }}
              </span>
              <span v-if="track.credit" class="truncate text-xs text-muted-foreground">
                {{ track.credit }}
              </span>
            </span>
          </component>
          <span
            v-if="track.lengthSeconds !== undefined"
            class="shrink-0 text-sm text-muted-foreground tabular-nums"
          >
            {{ formatLength(track.lengthSeconds) }}
          </span>
          <span :title="stateOf(track).label" class="flex shrink-0">
            <component
              :is="stateOf(track).icon"
              class="size-4"
              :class="stateOf(track).class"
              aria-hidden="true"
            />
            <span class="sr-only">{{ stateOf(track).label }}</span>
          </span>
          <Button
            v-if="canSave && track.downloaded"
            variant="ghost"
            size="icon"
            class="-my-1 -mr-2 text-muted-foreground"
            :aria-label="`Download ${track.name}`"
            :title="`Download ${track.name}`"
            @click="onSave(track)"
          >
            <DownloadIcon />
          </Button>
        </li>
      </ol>
    </section>
  </div>
</template>
