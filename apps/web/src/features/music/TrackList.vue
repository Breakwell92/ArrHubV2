<script setup lang="ts">
import { CircleCheckIcon, CircleDashedIcon, ClockIcon } from '@lucide/vue';
import { formatLength } from './format';
import type { Disc, TrackRow } from './tracks';

/** An album's tracks, by disc when there is more than one. */
defineProps<{ discs: Disc[] }>();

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
          <span class="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
            {{ track.number }}
          </span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate">{{ track.name }}</span>
            <span v-if="track.credit" class="truncate text-xs text-muted-foreground">
              {{ track.credit }}
            </span>
          </span>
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
        </li>
      </ol>
    </section>
  </div>
</template>
