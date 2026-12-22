<script setup lang="ts">
import type { AlbumType, MusicArtistDetail, MusicArtistId } from '@arrhub/contracts';
import { AlbumTypeSchema } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { ChevronLeftIcon, RefreshCwIcon, RotateCwIcon, SearchXIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useLibraryStore } from '@/features/library/library-store';
import TitleMoreMenu from '@/features/library/TitleMoreMenu.vue';
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';
import { useResource } from '@/stores/_base/resource';
import AlbumCard from './AlbumCard.vue';
import ArtistAvatar from './ArtistAvatar.vue';
import { albumTypeLabels, artistFacts, countOf } from './format';
import { useArtistsStore } from './music-store';
import { isAdmin } from '@/stores/session';

/** One artist: their albums in the library, and what is added for them as it comes out. */
const props = defineProps<{ artistId: string }>();
const id = computed(() => props.artistId as MusicArtistId);

const artist = useResource((signal) =>
  api.music.getArtist({ params: { artistId: id.value }, signal }),
);
artist.keepFresh();
watch(id, () => void artist.refresh());

const detail = computed(() => artist.data.value);
const notFound = computed(
  () => artist.error.value instanceof ApiError && artist.error.value.status === 404,
);
watch(
  () => detail.value?.name,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
);

const artists = useArtistsStore();
const saving = shallowRef<'idle' | 'saving' | 'refreshing'>('idle');
const saveError = shallowRef<string>();
const save = async (change: () => Promise<MusicArtistDetail>, kind: 'saving' | 'refreshing') => {
  saving.value = kind;
  saveError.value = undefined;
  try {
    artist.set(await change());
    artists.stale();
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : 'Something went wrong';
  } finally {
    saving.value = 'idle';
  }
};
const update = (body: { monitored?: boolean; albumTypes?: AlbumType[] }) =>
  save(() => api.music.updateArtist({ params: { artistId: id.value }, body }), 'saving');
const refresh = () =>
  save(() => api.music.refreshArtist({ params: { artistId: id.value } }), 'refreshing');

const albumTypes = AlbumTypeSchema.options;
const chooseTypes = (value: unknown) => {
  if (!Array.isArray(value)) return;
  const chosen = albumTypes.filter((type) => value.includes(type));
  // At least one kind: the last one can't be turned off.
  if (chosen.length > 0) void update({ albumTypes: chosen });
};
const chipClass =
  'h-11 rounded-full px-3.5 text-muted-foreground md:h-9 data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';

const router = useRouter();
const library = useLibraryStore();
const removing = shallowRef(false);
const removeOpen = shallowRef(false);
const removeError = shallowRef<string>();
const remove = async () => {
  const current = detail.value;
  if (!current || removing.value) return;
  removing.value = true;
  removeError.value = undefined;
  try {
    await api.music.removeArtist({ params: { artistId: current.id } });
    library.notice = `Removed ${current.name} and their albums from the library`;
    artists.stale();
    removeOpen.value = false;
    void router.replace('/music');
  } catch (error) {
    removeError.value = error instanceof Error ? error.message : 'It could not be removed';
  } finally {
    removing.value = false;
  }
};

const gridClass =
  'grid grid-cols-3 gap-x-2.5 gap-y-3 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] md:gap-x-4 md:gap-y-4';
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-5 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-6 md:px-8 md:pt-5 md:pb-8"
  >
    <div class="flex items-center justify-between gap-2">
      <Button variant="ghost" as-child class="-ml-2.5 text-muted-foreground">
        <RouterLink to="/music">
          <ChevronLeftIcon data-icon="inline-start" />
          Music
        </RouterLink>
      </Button>
      <TitleMoreMenu v-if="isAdmin && detail" @remove="removeOpen = true" />
    </div>

    <div v-if="artist.state.value === 'loading'" class="flex items-center gap-4" aria-busy="true">
      <Skeleton class="size-20 shrink-0 rounded-full" />
      <div class="flex flex-1 flex-col gap-2">
        <Skeleton class="h-7 w-1/2" />
        <Skeleton class="h-4 w-1/3" />
      </div>
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">Not in the library</h1>
        <EmptyDescription>This artist may have been removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/music">Go to music</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="!detail">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This artist didn't load</h1>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="artist.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section class="flex items-center gap-4" aria-labelledby="artist-name">
        <ArtistAvatar :name="detail.name" class="size-20 text-2xl md:size-28 md:text-3xl" />
        <div class="flex min-w-0 flex-col gap-1">
          <h1 id="artist-name" class="text-[22px] leading-tight font-bold md:text-3xl">
            {{ detail.name }}
          </h1>
          <p v-if="detail.disambiguation" class="text-sm text-muted-foreground">
            {{ detail.disambiguation }}
          </p>
          <p class="text-sm text-muted-foreground">
            {{
              [artistFacts(detail), countOf(detail.albums.length, 'album')]
                .filter(Boolean)
                .join(' · ')
            }}
          </p>
        </div>
      </section>

      <Alert v-if="saveError" variant="destructive" role="alert">
        <AlertTitle>Couldn't save that</AlertTitle>
        <AlertDescription>{{ saveError }}</AlertDescription>
      </Alert>

      <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <section class="flex min-w-0 flex-col gap-3" aria-labelledby="albums-heading">
          <h2 id="albums-heading" class="text-lg font-bold">Albums</h2>
          <p v-if="detail.albums.length === 0" class="text-muted-foreground">
            No albums of theirs are in the library yet. Look for new ones to add those MusicBrainz
            knows.
          </p>
          <ul v-else :class="gridClass" aria-label="Albums">
            <li v-for="album in detail.albums" :key="album.id" class="min-w-0">
              <AlbumCard :album eager />
            </li>
          </ul>
        </section>

        <Card v-if="isAdmin" size="sm">
          <CardHeader>
            <CardTitle as="h2">Settings</CardTitle>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel for="artist-monitored">Monitored</FieldLabel>
                <FieldDescription>Add their new albums as they come out.</FieldDescription>
              </FieldContent>
              <ToggleSwitch
                id="artist-monitored"
                :model-value="detail.monitored"
                :disabled="saving !== 'idle'"
                @update:model-value="update({ monitored: $event })"
              />
            </Field>
            <div class="flex flex-col gap-2">
              <span id="artist-types" class="text-sm font-medium">What to add</span>
              <ToggleGroup
                type="multiple"
                variant="outline"
                :spacing="2"
                class="flex-wrap"
                aria-labelledby="artist-types"
                :disabled="saving !== 'idle'"
                :model-value="detail.albumTypes"
                @update:model-value="chooseTypes"
              >
                <ToggleGroupItem
                  v-for="type in albumTypes"
                  :key="type"
                  :value="type"
                  :class="chipClass"
                >
                  {{ albumTypeLabels[type] }}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <Button variant="outline" :disabled="saving !== 'idle'" @click="refresh">
              <Spinner v-if="saving === 'refreshing'" data-icon="inline-start" />
              <RefreshCwIcon v-else data-icon="inline-start" />
              Look for new albums
            </Button>
          </CardContent>
        </Card>
      </div>

      <AlertDialog :open="removeOpen" @update:open="(open) => !removing && (removeOpen = open)">
        <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {{ detail.name }}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their {{ countOf(detail.albums.length, 'album') }} leave the library too. The files
              stay on disk.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p v-if="removeError" role="alert" class="text-sm text-destructive">{{ removeError }}</p>
          <AlertDialogFooter>
            <AlertDialogCancel :disabled="removing">Cancel</AlertDialogCancel>
            <Button variant="destructive" :disabled="removing" @click="remove">
              <Spinner v-if="removing" data-icon="inline-start" />
              Remove artist
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </template>
  </div>
</template>
