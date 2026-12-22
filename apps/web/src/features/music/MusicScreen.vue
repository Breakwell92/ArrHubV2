<script setup lang="ts">
import {
  ChevronRightIcon,
  ListFilterIcon,
  MusicIcon,
  PlusIcon,
  RotateCwIcon,
  SearchXIcon,
  XIcon,
} from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import RemovedNotice from '@/features/library/RemovedNotice.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import AlbumCard from './AlbumCard.vue';
import ArtistAvatar from './ArtistAvatar.vue';
import { countOf } from './format';
import { useAlbumsStore, useArtistsStore } from './music-store';
import { isAdmin } from '@/stores/session';

/** The music library, by artist or by album. Which is in the address, so going back keeps it. */
const route = useRoute();
const router = useRouter();

const views = [
  { value: 'artists', label: 'Artists' },
  { value: 'albums', label: 'Albums' },
] as const;
type View = (typeof views)[number]['value'];
const view = computed<View>(() => (route.query['view'] === 'albums' ? 'albums' : 'artists'));
const choose = (value: unknown) => {
  if (value !== 'artists' && value !== 'albums') return;
  void router.replace({ query: value === 'albums' ? { view: value } : {} });
};

const artists = useArtistsStore();
const albums = useAlbumsStore();
artists.keepFresh();
albums.keepFresh();

const search = shallowRef('');
const text = computed(() => search.value.trim().toLowerCase());
const shownArtists = computed(() =>
  (artists.data?.items ?? []).filter(({ name }) => name.toLowerCase().includes(text.value)),
);
const shownAlbums = computed(() =>
  (albums.data?.items ?? []).filter(({ title }) => title.toLowerCase().includes(text.value)),
);

const store = computed(() => (view.value === 'albums' ? albums : artists));
const shown = computed(() =>
  view.value === 'albums' ? shownAlbums.value.length : shownArtists.value.length,
);
const noun = computed(() => (view.value === 'albums' ? 'album' : 'artist'));
const placeholder = computed(() => {
  const total = view.value === 'albums' ? albums.data?.items.length : artists.data?.items.length;
  return `Filter ${total === undefined ? `${noun.value}s` : countOf(total, noun.value)}…`;
});

const gridClass =
  'grid grid-cols-3 gap-x-2.5 gap-y-3 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] md:gap-x-4 md:gap-y-4';
const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ScreenPage title="Music" class="max-md:pb-24">
    <template #actions>
      <Button v-if="isAdmin" as-child class="max-md:hidden">
        <RouterLink to="/music/add">
          <PlusIcon data-icon="inline-start" />
          Add music
        </RouterLink>
      </Button>
    </template>

    <RemovedNotice />

    <div class="flex flex-col gap-3 md:flex-row md:items-center">
      <ToggleGroup
        type="single"
        variant="outline"
        :spacing="2"
        aria-label="Show"
        :model-value="view"
        @update:model-value="choose"
      >
        <ToggleGroupItem
          v-for="item in views"
          :key="item.value"
          :value="item.value"
          :class="chipClass"
        >
          {{ item.label }}
        </ToggleGroupItem>
      </ToggleGroup>
      <div class="relative min-w-0 flex-1 md:max-w-sm">
        <ListFilterIcon
          class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground md:left-3 md:size-4"
          aria-hidden="true"
        />
        <Input
          v-model="search"
          type="text"
          role="searchbox"
          autocomplete="off"
          :aria-label="`Filter ${noun}s by name`"
          :placeholder
          class="h-11 rounded-full pr-11 pl-12 md:h-9 md:pr-9 md:pl-9"
        />
        <button
          v-if="search !== ''"
          type="button"
          aria-label="Clear the text"
          class="absolute top-0 right-0 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
          @click="search = ''"
        >
          <XIcon class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="store.state === 'loading'" aria-busy="true" aria-label="Loading the music">
      <div v-if="view === 'albums'" :class="gridClass">
        <Skeleton v-for="index in 9" :key="index" class="aspect-square w-full rounded-md" />
      </div>
      <div v-else class="flex flex-col gap-2">
        <Skeleton v-for="index in 5" :key="index" class="h-16 w-full rounded-md" />
      </div>
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><MusicIcon /></EmptyMedia>
        <EmptyTitle>The music didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><MusicIcon /></EmptyMedia>
        <EmptyTitle>No {{ noun }}s yet</EmptyTitle>
        <EmptyDescription v-if="isAdmin"
          >Add an artist or an album from MusicBrainz to start.</EmptyDescription
        >
      </EmptyHeader>
      <EmptyContent v-if="isAdmin">
        <Button as-child>
          <RouterLink to="/music/add"><PlusIcon data-icon="inline-start" />Add music</RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="shown === 0">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle>Nothing matches</EmptyTitle>
        <EmptyDescription>No {{ noun }}s match “{{ search.trim() }}”.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="search = ''">
          <XIcon data-icon="inline-start" />
          Clear the text
        </Button>
      </EmptyContent>
    </Empty>

    <ul v-else-if="view === 'albums'" :class="gridClass" aria-label="Albums">
      <li v-for="(album, index) in shownAlbums" :key="album.id" class="min-w-0">
        <AlbumCard :album :eager="index < 12" />
      </li>
    </ul>

    <ul v-else class="-mx-2 flex flex-col" aria-label="Artists">
      <li v-for="artist in shownArtists" :key="artist.id">
        <RouterLink
          :to="`/music/artists/${artist.id}`"
          class="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ArtistAvatar :name="artist.name" />
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="truncate font-medium">{{ artist.name }}</span>
            <span class="text-xs text-muted-foreground">
              {{ countOf(artist.albumCount, 'album') }} · {{ artist.downloadedCount }} downloaded
              <template v-if="!artist.monitored"> · Not monitored</template>
            </span>
          </span>
          <ChevronRightIcon class="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>

    <RouterLink
      v-if="isAdmin"
      to="/music/add"
      aria-label="Add music"
      class="fixed right-[calc(env(safe-area-inset-right)+1rem)] bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+1rem)] z-30 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:hidden"
    >
      <PlusIcon class="size-6" aria-hidden="true" />
    </RouterLink>
  </ScreenPage>
</template>
