<script setup lang="ts">
import { PlusIcon, SaveIcon, StarIcon, Trash2Icon } from '@lucide/vue';
import { computed, ref, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useGeneralSettingsStore } from '../_shared/general-settings-store';
import LoadState from '../_shared/LoadState.vue';
import { folderMediaTypes, type FolderMediaType, mediaTypeNames } from '../_shared/media-types';
import { problemMessage } from '../_shared/problem';
import {
  changedFrom,
  makeDefault,
  type MediaFolder,
  type PathMapping,
  pathProblem,
  trimFolders,
  trimMappings,
} from './folders';

const settings = useGeneralSettingsStore();
settings.keepFresh();

const folders = ref<MediaFolder[]>([]);
const mappings = ref<PathMapping[]>([]);
watch(
  () => settings.data,
  (data) => {
    if (!data) return;
    folders.value = data.mediaFolders.map((folder) => ({ ...folder }));
    mappings.value = data.pathMappings.map((mapping) => ({ ...mapping }));
  },
  { immediate: true },
);

const foldersOf = (mediaType: FolderMediaType) =>
  folders.value.filter((folder) => folder.mediaType === mediaType);

const addFolder = (mediaType: FolderMediaType) => {
  folders.value.push({ mediaType, path: '' });
};
const removeFolder = (folder: MediaFolder) => {
  folders.value = folders.value.filter((item) => item !== folder);
};
const addMapping = () => {
  mappings.value.push({ downloadClientPath: '', serverPath: '' });
};
const removeMapping = (index: number) => {
  mappings.value.splice(index, 1);
};

const attempted = shallowRef(false);
const problemOf = (path: string) => (attempted.value ? pathProblem(path) : undefined);
const invalid = computed(
  () =>
    folders.value.some(({ path }) => pathProblem(path)) ||
    mappings.value.some(
      ({ downloadClientPath, serverPath }) =>
        pathProblem(downloadClientPath) || pathProblem(serverPath),
    ),
);
const changed = computed(
  () =>
    settings.data !== undefined &&
    (changedFrom(trimFolders(folders.value), settings.data.mediaFolders) ||
      changedFrom(trimMappings(mappings.value), settings.data.pathMappings)),
);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');
const save = async () => {
  attempted.value = true;
  if (invalid.value || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    // A list in a patch replaces the saved one.
    await settings.update({
      mediaFolders: trimFolders(folders.value),
      pathMappings: trimMappings(mappings.value),
    });
    attempted.value = false;
    status.value = 'Saved.';
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

const addLabels: Record<FolderMediaType, string> = {
  film: 'Add a film folder',
  series: 'Add a series folder',
  anime: 'Add an anime folder',
  music: 'Add a music folder',
  game: 'Add a games folder',
};
const inputClass = 'h-11 md:h-9';
</script>

<template>
  <LoadState :state="settings.state" :error="settings.error" @retry="settings.refresh">
    <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <Card>
        <CardHeader>
          <CardTitle><h2>Media folders</h2></CardTitle>
          <CardDescription>
            Where finished downloads are put, as paths on the server. The first folder of each type
            is where new titles go unless you choose another.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-5">
          <section
            v-for="mediaType in folderMediaTypes"
            :key="mediaType"
            :aria-labelledby="`folders-${mediaType}`"
            class="flex flex-col gap-2"
          >
            <h3 :id="`folders-${mediaType}`" class="text-sm font-semibold">
              {{ mediaTypeNames[mediaType] }}
            </h3>
            <p v-if="foldersOf(mediaType).length === 0" class="text-sm text-muted-foreground">
              No folder yet, so titles of this type can't be imported.
            </p>
            <div
              v-for="(folder, index) in foldersOf(mediaType)"
              :key="index"
              class="flex flex-col gap-1"
              data-folder
            >
              <div class="flex items-center gap-1.5">
                <Input
                  v-model="folder.path"
                  :aria-label="`${mediaTypeNames[mediaType]} folder ${index + 1}`"
                  spellcheck="false"
                  placeholder="/media/films"
                  :class="inputClass"
                  :aria-invalid="!!problemOf(folder.path) || undefined"
                />
                <Badge v-if="index === 0" variant="secondary" class="shrink-0">Default</Badge>
                <Button
                  v-else
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="size-11 shrink-0 md:size-9"
                  :aria-label="`Make ${folder.path || 'this folder'} the default`"
                  @click="folders = makeDefault(folders, folder)"
                >
                  <StarIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="size-11 shrink-0 text-destructive md:size-9"
                  :aria-label="`Remove ${folder.path || 'this folder'}`"
                  @click="removeFolder(folder)"
                >
                  <Trash2Icon />
                </Button>
              </div>
              <FieldError v-if="problemOf(folder.path)">{{ problemOf(folder.path) }}</FieldError>
            </div>
            <Button
              type="button"
              variant="outline"
              class="w-fit"
              :class="inputClass"
              @click="addFolder(mediaType)"
            >
              <PlusIcon data-icon="inline-start" />
              {{ addLabels[mediaType] }}
            </Button>
          </section>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle><h2>Path mapping</h2></CardTitle>
          <CardDescription>
            For when qBittorrent sees the same files under another path, such as in a container.
            ArrHub swaps the start of a path qBittorrent reports for the one on this server.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <p v-if="mappings.length === 0" class="text-sm text-muted-foreground">
            None. qBittorrent and ArrHub see the same paths.
          </p>
          <div
            v-for="(mapping, index) in mappings"
            :key="index"
            class="flex flex-col gap-1.5 rounded-lg border p-3"
            data-mapping
          >
            <div class="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
              <div class="flex flex-col gap-1">
                <label :for="`mapping-client-${index}`" class="text-xs text-muted-foreground">
                  qBittorrent's path
                </label>
                <Input
                  :id="`mapping-client-${index}`"
                  v-model="mapping.downloadClientPath"
                  spellcheck="false"
                  placeholder="/data/torrents"
                  :class="inputClass"
                  :aria-invalid="!!problemOf(mapping.downloadClientPath) || undefined"
                />
                <FieldError v-if="problemOf(mapping.downloadClientPath)">
                  {{ problemOf(mapping.downloadClientPath) }}
                </FieldError>
              </div>
              <div class="flex flex-col gap-1">
                <label :for="`mapping-server-${index}`" class="text-xs text-muted-foreground">
                  The same on this server
                </label>
                <Input
                  :id="`mapping-server-${index}`"
                  v-model="mapping.serverPath"
                  spellcheck="false"
                  placeholder="/downloads"
                  :class="inputClass"
                  :aria-invalid="!!problemOf(mapping.serverPath) || undefined"
                />
                <FieldError v-if="problemOf(mapping.serverPath)">
                  {{ problemOf(mapping.serverPath) }}
                </FieldError>
              </div>
              <Button
                type="button"
                variant="ghost"
                class="h-11 w-fit text-destructive sm:mt-5 md:h-9"
                @click="removeMapping(index)"
              >
                <Trash2Icon data-icon="inline-start" />
                Remove
              </Button>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            class="w-fit"
            :class="inputClass"
            @click="addMapping"
          >
            <PlusIcon data-icon="inline-start" />
            Add a mapping
          </Button>
        </CardContent>
      </Card>

      <Alert v-if="failure" variant="destructive" role="alert">
        <AlertDescription>{{ failure }}</AlertDescription>
      </Alert>
      <div class="flex items-center gap-3">
        <Button type="submit" :class="inputClass" :disabled="saving || !changed">
          <Spinner v-if="saving" data-icon="inline-start" />
          <SaveIcon v-else data-icon="inline-start" />
          Save folders and mappings
        </Button>
        <p role="status" class="text-sm text-muted-foreground">
          {{ changed ? 'Not saved yet' : status }}
        </p>
      </div>
    </form>
  </LoadState>
</template>
