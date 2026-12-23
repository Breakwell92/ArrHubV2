<script setup lang="ts">
import type {
  AlbumType,
  LibraryTitleDetail,
  MetadataResult,
  MusicArtistDetail,
  MusicArtistLookup,
  QualityProfileId,
} from '@arrhub/contracts';
import { AlbumTypeSchema } from '@arrhub/contracts';
import { PlusIcon } from '@lucide/vue';
import { computed, shallowRef, watchEffect } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';
import { profilesFor } from '@/stores/quality-profiles';
import { albumTypeLabels } from './format';
import { isAdmin } from '@/stores/session';

/**
 * The choices for adding an artist or one album: quality profile, folder, monitoring and searching
 * now. An artist also has which of their albums to add.
 */
const props = defineProps<{
  artist?: MusicArtistLookup;
  album?: Pick<MetadataResult, 'mediaType' | 'externalIds'>;
}>();
const kind = computed(() => (props.artist ? 'artist' : 'album'));
const emit = defineEmits<{
  addedArtist: [artist: MusicArtistDetail];
  addedAlbum: [album: LibraryTitleDetail];
}>();

const options = useLibraryOptionsStore();
options.keepFresh();

const profiles = computed(() => profilesFor(options.data?.profiles ?? [], 'music'));
const folders = computed(() => options.foldersFor('music'));

const qualityProfileId = shallowRef<QualityProfileId | ''>('');
const rootFolder = shallowRef('');
const monitored = shallowRef(true);
const searchNow = shallowRef(true);
const monitorAlbums = shallowRef<'all' | 'future'>('all');
const albumTypes = shallowRef<AlbumType[]>(['album', 'ep']);

watchEffect(() => {
  const data = options.data;
  if (!data) return;
  const defaults = data.defaultQualityProfiles;
  if (qualityProfileId.value === '' && defaults) {
    const saved = defaults.music;
    const fallback = profiles.value.find(({ id }) => id === saved) ?? profiles.value[0];
    qualityProfileId.value = fallback?.id ?? '';
  }
  if (rootFolder.value === '') rootFolder.value = folders.value[0] ?? '';
});

const chooseTypes = (value: unknown) => {
  if (!Array.isArray(value)) return;
  const chosen = AlbumTypeSchema.options.filter((type) => value.includes(type));
  if (chosen.length > 0) albumTypes.value = chosen;
};
const chipClass =
  'h-11 rounded-full px-3.5 text-muted-foreground md:h-9 data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';

const adding = shallowRef(false);
const error = shallowRef<string>();

const add = async () => {
  adding.value = true;
  error.value = undefined;
  const shared = {
    monitored: monitored.value,
    searchNow: monitored.value && searchNow.value,
    ...(qualityProfileId.value && { qualityProfileId: qualityProfileId.value }),
    ...(rootFolder.value && { rootFolder: rootFolder.value }),
  };
  try {
    if (props.artist) {
      const artist = await api.music.addArtist({
        body: {
          ...shared,
          musicbrainzId: props.artist.id,
          albumTypes: albumTypes.value,
          monitorAlbums: monitorAlbums.value,
        },
      });
      emit('addedArtist', artist);
    } else if (props.album) {
      const { mediaType, externalIds } = props.album;
      const album = await api.library.add({ body: { ...shared, mediaType, externalIds } });
      emit('addedAlbum', album);
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : 'It could not be added';
  } finally {
    adding.value = false;
  }
};
</script>

<template>
  <form class="flex flex-col gap-5" @submit.prevent="add">
    <FieldGroup class="gap-5">
      <template v-if="kind === 'artist'">
        <div class="flex flex-col gap-2">
          <span id="add-types" class="text-sm font-medium">What to add</span>
          <ToggleGroup
            type="multiple"
            variant="outline"
            :spacing="2"
            class="flex-wrap"
            aria-labelledby="add-types"
            :model-value="albumTypes"
            @update:model-value="chooseTypes"
          >
            <ToggleGroupItem
              v-for="type in AlbumTypeSchema.options"
              :key="type"
              :value="type"
              :class="chipClass"
            >
              {{ albumTypeLabels[type] }}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <Field>
          <FieldLabel for="add-which">Albums to want</FieldLabel>
          <NativeSelect
            id="add-which"
            v-model="monitorAlbums"
            class="w-full [&_select]:h-11 md:[&_select]:h-9"
          >
            <NativeSelectOption value="all">Every album, out now and to come</NativeSelectOption>
            <NativeSelectOption value="future">Only albums still to come</NativeSelectOption>
          </NativeSelect>
        </Field>
      </template>
      <Field>
        <FieldLabel for="add-quality">Quality profile</FieldLabel>
        <NativeSelect
          id="add-quality"
          v-model="qualityProfileId"
          class="w-full [&_select]:h-11 md:[&_select]:h-9"
          :disabled="profiles.length === 0"
        >
          <NativeSelectOption v-if="options.data && !options.data.defaultQualityProfiles" value="">
            The usual one
          </NativeSelectOption>
          <NativeSelectOption v-for="profile in profiles" :key="profile.id" :value="profile.id">
            {{ profile.name }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field v-if="isAdmin">
        <FieldLabel for="add-folder">Folder</FieldLabel>
        <NativeSelect
          id="add-folder"
          v-model="rootFolder"
          class="w-full [&_select]:h-11 md:[&_select]:h-9"
          :disabled="folders.length === 0"
        >
          <NativeSelectOption v-for="folder in folders" :key="folder" :value="folder">
            {{ folder }}
          </NativeSelectOption>
        </NativeSelect>
        <FieldDescription v-if="options.data && folders.length === 0">
          There is no music folder yet. Add one in Settings.
        </FieldDescription>
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="add-monitored">Monitored</FieldLabel>
          <FieldDescription>
            {{
              kind === 'artist'
                ? 'Add their new albums as they come out.'
                : 'Look for missing tracks, and for upgrades.'
            }}
          </FieldDescription>
        </FieldContent>
        <ToggleSwitch id="add-monitored" v-model="monitored" />
      </Field>
      <Field orientation="horizontal" :data-disabled="!monitored || undefined">
        <FieldContent>
          <FieldLabel for="add-search">Search now</FieldLabel>
          <FieldDescription>Start looking for downloads straight away.</FieldDescription>
        </FieldContent>
        <ToggleSwitch id="add-search" v-model="searchNow" :disabled="!monitored" />
      </Field>
    </FieldGroup>

    <Alert v-if="error" variant="destructive" role="alert">
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Button type="submit" size="lg" class="h-11" :disabled="adding || options.data === undefined">
      <Spinner v-if="adding" data-icon="inline-start" />
      <PlusIcon v-else data-icon="inline-start" />
      {{ kind === 'artist' ? 'Add artist' : 'Add album' }}
    </Button>
  </form>
</template>
