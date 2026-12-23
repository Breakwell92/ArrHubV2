<script setup lang="ts">
import type {
  LibraryTitleDetail,
  MetadataResult,
  MusicArtistDetail,
  MusicArtistLookup,
  MusicTrackLookup,
} from '@arrhub/contracts';
import { ChevronLeftIcon, CircleCheckIcon, PlusIcon, SearchIcon, SearchXIcon } from '@lucide/vue';
import { useDebounceFn, useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import PosterImage from '@/features/library/PosterImage.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { useResource } from '@/stores/_base/resource';
import AddMusicForm from './AddMusicForm.vue';
import ArtistAvatar from './ArtistAvatar.vue';
import { artistFacts } from './format';
import TrackMatch from './TrackMatch.vue';
import { useAlbumsStore, useArtistsStore } from './music-store';

/** Looks up an artist, an album or a song at MusicBrainz, and adds the artist or an album. What is typed is in the address. */
const route = useRoute();
const router = useRouter();
const ownRoute = route.name;

const first = (value: LocationQuery[string] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;

const query = computed(() => (route.name === ownRoute ? (first(route.query['q']) ?? '') : ''));
type Kind = 'artist' | 'album' | 'track';
const kind = computed<Kind>(() => {
  const asked = first(route.query['kind']);
  return asked === 'album' || asked === 'track' ? asked : 'artist';
});

const change = (next: { q?: string; kind?: Kind }) => {
  const q = next.q ?? query.value;
  const chosen = next.kind ?? kind.value;
  void router.replace({ query: { ...(q && { q }), ...(chosen !== 'artist' && { kind: chosen }) } });
};
const chooseKind = (value: unknown) => {
  if (value === 'artist' || value === 'album' || value === 'track') change({ kind: value });
};

const typed = shallowRef(query.value);
const searchSoon = useDebounceFn((value: string) => {
  change({ q: value.trim() });
}, 300);
watch(typed, (value) => void searchSoon(value));

type Found =
  | { kind: 'artist'; items: MusicArtistLookup[] }
  | { kind: 'album'; items: MetadataResult[] }
  | { kind: 'track'; items: MusicTrackLookup[] };
const results = useResource<Found>(
  async (signal) => {
    const text = query.value;
    if (kind.value === 'artist') {
      if (!text) return { kind: 'artist', items: [] };
      const { items } = await api.music.lookupArtists({ query: { text }, signal });
      return { kind: 'artist', items };
    }
    if (kind.value === 'track') {
      if (!text) return { kind: 'track', items: [] };
      const { items } = await api.music.lookupTracks({ query: { text }, signal });
      return { kind: 'track', items };
    }
    if (!text) return { kind: 'album', items: [] };
    const { results: found } = await api.metadata.search({
      query: { query: text, mediaType: 'music' },
      signal,
    });
    return { kind: 'album', items: found.filter(({ mediaType }) => mediaType === 'music') };
  },
  { isEmpty: ({ items }) => items.length === 0, answersQuery: true },
);
results.keepFresh();
watch([query, kind], () => void results.refresh());

const artistsFound = computed(() =>
  results.data.value?.kind === 'artist' ? results.data.value.items : [],
);
const albumsFound = computed(() =>
  results.data.value?.kind === 'album' ? results.data.value.items : [],
);
const tracksFound = computed(() =>
  results.data.value?.kind === 'track' ? results.data.value.items : [],
);

const albumKey = ({ externalIds }: MetadataResult) =>
  Object.entries(externalIds)
    .map(([source, value]) => `${source}=${value}`)
    .join(',');

type ChosenAlbum = Pick<MetadataResult, 'mediaType' | 'externalIds' | 'title'>;
/** `track` is the song an album was found by. */
const chosen = shallowRef<{ artist: MusicArtistLookup } | { album: ChosenAlbum; track?: string }>();
const sheetOpen = computed({
  get: () => chosen.value !== undefined,
  set: (open) => {
    if (!open) chosen.value = undefined;
  },
});
const chosenName = computed(() => {
  const value = chosen.value;
  if (!value) return '';
  return 'artist' in value ? value.artist.name : value.album.title;
});
const chosenAbout = computed(() => {
  const value = chosen.value;
  if (!value) return '';
  if ('artist' in value) return 'An artist and their albums';
  return value.track === undefined
    ? 'One album'
    : `Everything on it is downloaded, not only “${value.track}”.`;
});
const wide = useMediaQuery('(min-width: 768px)');

const artists = useArtistsStore();
const albums = useAlbumsStore();
const onAddedArtist = (artist: MusicArtistDetail) => {
  chosen.value = undefined;
  artists.stale();
  albums.stale();
  void router.push(`/music/artists/${artist.id}`);
};
const onAddedAlbum = (album: LibraryTitleDetail) => {
  chosen.value = undefined;
  albums.stale();
  void router.push(`/music/albums/${album.id}`);
};

const hints: Record<Kind, string> = {
  artist: 'Artist name',
  album: 'Album title',
  track: 'Track name, and artist if you know it',
};
const hint = computed(() => hints[kind.value]);
const intros: Record<Kind, string> = {
  artist: 'Add an artist to get their albums, and new ones as they come out.',
  album: 'Add one album without its artist.',
  track: 'Find a track, then add the album, EP or single it is on.',
};
const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ScreenPage title="Add music">
    <template #actions>
      <Button variant="ghost" as-child class="text-muted-foreground">
        <RouterLink to="/music">
          <ChevronLeftIcon data-icon="inline-start" />
          Music
        </RouterLink>
      </Button>
    </template>

    <div class="flex w-full max-w-3xl flex-col gap-4 md:gap-5">
      <div class="flex flex-col gap-3">
        <ToggleGroup
          type="single"
          variant="outline"
          :spacing="2"
          aria-label="Look up"
          :model-value="kind"
          @update:model-value="chooseKind"
        >
          <ToggleGroupItem value="artist" :class="chipClass">An artist</ToggleGroupItem>
          <ToggleGroupItem value="album" :class="chipClass">One album</ToggleGroupItem>
          <ToggleGroupItem value="track" :class="chipClass">A track</ToggleGroupItem>
        </ToggleGroup>
        <div class="relative">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            v-model="typed"
            type="search"
            autofocus
            :aria-label="hint"
            :placeholder="hint"
            class="h-11 pl-9 md:h-9"
          />
        </div>
      </div>

      <Empty v-if="!query">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchIcon /></EmptyMedia>
          <EmptyTitle>Look something up</EmptyTitle>
          <EmptyDescription>
            {{ intros[kind] }}
            Results come from MusicBrainz.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>

      <div
        v-else-if="results.state.value === 'loading'"
        class="flex flex-col gap-3"
        aria-busy="true"
      >
        <div v-for="index in 4" :key="index" class="flex items-center gap-3">
          <Skeleton class="size-14 shrink-0 rounded-md" />
          <div class="flex flex-1 flex-col gap-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-3 w-1/4" />
          </div>
        </div>
      </div>

      <Alert v-else-if="results.state.value === 'error'" variant="destructive">
        <AlertTitle>The search didn't work</AlertTitle>
        <AlertDescription>MusicBrainz may be unreachable. Try again in a moment.</AlertDescription>
      </Alert>

      <Empty v-else-if="results.state.value === 'empty'">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
          <EmptyTitle>Nothing found</EmptyTitle>
          <EmptyDescription>Check the spelling, or try fewer words.</EmptyDescription>
        </EmptyHeader>
      </Empty>

      <ul v-else-if="kind === 'artist'" class="-mx-2 flex flex-col" aria-label="Artists found">
        <li
          v-for="artist in artistsFound"
          :key="artist.id"
          class="flex items-center gap-3 rounded-md px-2 py-2.5"
        >
          <ArtistAvatar :name="artist.name" />
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="truncate font-medium">{{ artist.name }}</span>
            <span class="truncate text-xs text-muted-foreground">
              {{ [artist.disambiguation, artistFacts(artist)].filter(Boolean).join(' · ') }}
            </span>
          </div>
          <Button v-if="artist.artistId" as-child variant="ghost" class="shrink-0 text-brand">
            <RouterLink :to="`/music/artists/${artist.artistId}`">
              <CircleCheckIcon data-icon="inline-start" />
              In library
            </RouterLink>
          </Button>
          <Button
            v-else
            class="shrink-0"
            :aria-label="`Add ${artist.name}`"
            @click="chosen = { artist }"
          >
            <PlusIcon data-icon="inline-start" />
            Add
          </Button>
        </li>
      </ul>

      <ul v-else-if="kind === 'track'" class="flex flex-col gap-3" aria-label="Tracks found">
        <TrackMatch
          v-for="track in tracksFound"
          :key="track.recordingId"
          :track
          @add="chosen = { album: $event.title, track: track.title }"
        />
      </ul>

      <ul v-else class="-mx-2 flex flex-col" aria-label="Albums found">
        <li
          v-for="album in albumsFound"
          :key="albumKey(album)"
          class="flex items-center gap-3 rounded-md px-2 py-2.5"
        >
          <PosterImage :src="album.posterUrl" class="aspect-square w-14 shrink-0" />
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="truncate font-medium">{{ album.title }}</span>
            <span v-if="album.year" class="text-xs text-muted-foreground">{{ album.year }}</span>
          </div>
          <Button v-if="album.library" as-child variant="ghost" class="shrink-0 text-brand">
            <RouterLink :to="`/music/albums/${album.library.titleId}`">
              <CircleCheckIcon data-icon="inline-start" />
              In library
            </RouterLink>
          </Button>
          <Button
            v-else
            class="shrink-0"
            :aria-label="`Add ${album.title}`"
            @click="chosen = { album }"
          >
            <PlusIcon data-icon="inline-start" />
            Add
          </Button>
        </li>
      </ul>
    </div>

    <Sheet v-model:open="sheetOpen">
      <SheetContent
        :side="wide ? 'right' : 'bottom'"
        class="max-h-[92dvh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+1rem)] data-[side=bottom]:rounded-t-xl data-[side=right]:sm:max-w-md"
      >
        <template v-if="chosen">
          <SheetHeader class="pr-12">
            <SheetTitle class="truncate">Add {{ chosenName }}</SheetTitle>
            <SheetDescription>
              {{ chosenAbout }}
            </SheetDescription>
          </SheetHeader>
          <div class="px-4">
            <AddMusicForm
              v-if="'artist' in chosen"
              :artist="chosen.artist"
              @added-artist="onAddedArtist"
            />
            <AddMusicForm v-else :album="chosen.album" @added-album="onAddedAlbum" />
          </div>
        </template>
      </SheetContent>
    </Sheet>
  </ScreenPage>
</template>
