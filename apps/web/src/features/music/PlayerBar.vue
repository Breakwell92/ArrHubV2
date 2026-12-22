<script setup lang="ts">
import { PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon, XIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import PosterImage from '@/features/library/PosterImage.vue';
import { formatLength } from './format';
import { useMusicPlayer } from './player-store';

/** The track that is playing, on every screen until it is closed. The layout places it. */
const player = useMusicPlayer();

const onSeek = (event: Event) => {
  player.seek(Number((event.target as HTMLInputElement).value));
};
</script>

<template>
  <section
    v-if="player.queue && player.track"
    aria-label="Music player"
    class="flex h-(--player-space) items-center gap-2 border-t border-sidebar-border bg-sidebar pr-[calc(env(safe-area-inset-right)+0.5rem)] pl-[calc(env(safe-area-inset-left)+0.75rem)] md:gap-4 md:px-4"
  >
    <RouterLink
      :to="`/music/albums/${player.queue.titleId}`"
      class="flex min-w-0 flex-1 items-center gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:max-w-64"
    >
      <PosterImage :src="player.queue.coverUrl" class="size-11 shrink-0" />
      <span class="flex min-w-0 flex-col">
        <span class="truncate text-sm font-medium">{{ player.track.name }}</span>
        <span v-if="player.error" role="alert" class="truncate text-xs text-destructive">
          {{ player.error }}
        </span>
        <span v-else class="truncate text-xs text-muted-foreground">
          {{ player.track.artist ?? player.queue.album }}
        </span>
      </span>
    </RouterLink>

    <div class="flex shrink-0 items-center">
      <Button
        variant="ghost"
        size="icon-lg"
        class="max-md:hidden"
        aria-label="Previous track"
        @click="player.previous()"
      >
        <SkipBackIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-lg"
        :aria-label="player.playing ? 'Pause' : 'Play'"
        @click="player.toggle()"
      >
        <component :is="player.playing ? PauseIcon : PlayIcon" class="size-5 fill-current" />
      </Button>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Next track"
        :disabled="!player.hasNext"
        @click="player.next()"
      >
        <SkipForwardIcon />
      </Button>
    </div>

    <!-- On a phone, a thin line along the top. Its touch area is taller than it looks. -->
    <div
      class="flex items-center gap-2 text-xs text-muted-foreground tabular-nums max-md:absolute max-md:inset-x-0 max-md:-top-2 max-md:h-4 md:flex-1"
    >
      <span class="max-md:hidden">{{ formatLength(Math.floor(player.position)) }}</span>
      <input
        type="range"
        min="0"
        :max="player.duration"
        step="any"
        :value="player.position"
        :disabled="player.duration === 0"
        aria-label="Position in the track"
        :aria-valuetext="`${formatLength(Math.floor(player.position))} of ${formatLength(Math.floor(player.duration))}`"
        class="h-1 w-full cursor-pointer accent-brand"
        @input="onSeek"
      />
      <span class="max-md:hidden">{{ formatLength(Math.floor(player.duration)) }}</span>
    </div>

    <Button variant="ghost" size="icon-lg" aria-label="Close the player" @click="player.close()">
      <XIcon />
    </Button>
  </section>
</template>
