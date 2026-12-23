<script setup lang="ts">
import type { MusicTrackLookup } from '@arrhub/contracts';
import { CircleCheckIcon, PlusIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { formatLength } from './format';

/** A song found at MusicBrainz, with the albums it is on, each to add or already in the library. */
type Album = MusicTrackLookup['albums'][number];
const props = defineProps<{ track: MusicTrackLookup }>();
defineEmits<{ add: [album: Album] }>();

/** Albums shown at first. A known song is on dozens of compilations. */
const few = 3;
const all = shallowRef(false);
const albums = computed(() => (all.value ? props.track.albums : props.track.albums.slice(0, few)));
const more = computed(() => props.track.albums.length - albums.value.length);

/** Such as "Album · Compilation · 2003 · Various Artists". The artist only when not the song's. */
const factsOf = (album: Album) =>
  [
    album.primaryType,
    ...album.secondaryTypes,
    album.title.year,
    album.artist === props.track.artist ? undefined : album.artist,
  ]
    .filter(Boolean)
    .join(' · ');
</script>

<template>
  <li class="flex flex-col rounded-lg border bg-card px-3 py-2.5">
    <div class="flex min-w-0 flex-col gap-0.5">
      <span class="font-medium break-words">{{ track.title }}</span>
      <span class="text-xs text-muted-foreground">
        {{
          [track.artist, track.lengthSeconds && formatLength(track.lengthSeconds)]
            .filter(Boolean)
            .join(' · ')
        }}
      </span>
    </div>
    <ul class="mt-2 flex flex-col border-t pt-1" :aria-label="`Albums with ${track.title}`">
      <li
        v-for="album in albums"
        :key="album.title.externalIds.musicbrainz"
        class="flex items-center gap-3 py-1.5"
      >
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="truncate text-sm">{{ album.title.title }}</span>
          <span class="truncate text-xs text-muted-foreground">{{ factsOf(album) }}</span>
        </div>
        <Button v-if="album.titleId" as-child variant="ghost" class="shrink-0 text-brand">
          <RouterLink :to="`/music/albums/${album.titleId}`">
            <CircleCheckIcon data-icon="inline-start" />
            In library
          </RouterLink>
        </Button>
        <Button
          v-else
          variant="outline"
          class="shrink-0"
          :aria-label="`Add ${album.title.title} (${factsOf(album)})`"
          @click="$emit('add', album)"
        >
          <PlusIcon data-icon="inline-start" />
          Add
        </Button>
      </li>
    </ul>
    <Button
      v-if="more > 0"
      variant="ghost"
      class="mt-1 self-start text-muted-foreground"
      @click="all = true"
    >
      Show {{ more }} more
    </Button>
  </li>
</template>
