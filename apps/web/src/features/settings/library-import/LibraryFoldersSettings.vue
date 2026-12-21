<script setup lang="ts">
import { FolderSearchIcon, SearchIcon, ShieldCheckIcon } from '@lucide/vue';
import { computed, ref, shallowRef, watch } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { formatBytes } from '@/features/library/format';
import { problemMessage } from '../_shared/problem';
import {
  type LibraryImportMediaType,
  type LibraryImportResult,
  libraryImportApi,
  libraryImportTypes,
  matchLabel,
  type MetadataResult,
  type UnmappedFolders,
  typeNames,
} from './library-import-api';

const mediaType = shallowRef<LibraryImportMediaType>('film');
const listed = shallowRef<UnmappedFolders>();
const failure = shallowRef<string>();
const busy = shallowRef<'scan' | 'add'>();
const result = shallowRef<LibraryImportResult>();

/** The match chosen for each folder, by path, and which folders are ticked. */
const chosen = ref(new Map<string, MetadataResult>());
const ticked = ref(new Set<string>());

const scan = async () => {
  busy.value = 'scan';
  failure.value = undefined;
  result.value = undefined;
  try {
    listed.value = await libraryImportApi.unmapped(mediaType.value);
    chosen.value = new Map(
      listed.value.folders.flatMap(({ path, match }) => (match ? [[path, match] as const] : [])),
    );
    // Folders with a match start ticked, so the usual case is one press.
    // A match already in the library can't be added again, so it waits for another choice.
    ticked.value = new Set(
      listed.value.folders.flatMap(({ path, match }) =>
        match && match.library === undefined ? [path] : [],
      ),
    );
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};

const toggle = (path: string) => {
  const next = new Set(ticked.value);
  if (next.has(path)) next.delete(path);
  else if (chosen.value.has(path)) next.add(path);
  ticked.value = next;
};

// Another match for one folder at a time.
const searching = shallowRef<string>();
const searchText = shallowRef('');
const searchResults = shallowRef<MetadataResult[]>([]);
const searchFailure = shallowRef<string>();
const openSearch = (path: string, text: string) => {
  searching.value = path;
  searchText.value = text;
  searchResults.value = [];
  searchFailure.value = undefined;
};
const runSearch = async () => {
  if (searchText.value.trim().length < 2) return;
  searchFailure.value = undefined;
  try {
    searchResults.value = await libraryImportApi.search(searchText.value.trim(), mediaType.value);
    if (searchResults.value.length === 0) searchFailure.value = 'Nothing found. Try other words.';
  } catch (reason) {
    searchFailure.value = problemMessage(reason);
  }
};
const pick = (path: string, match: MetadataResult) => {
  chosen.value = new Map(chosen.value).set(path, match);
  ticked.value = new Set(ticked.value).add(path);
  searching.value = undefined;
};

// A list only stands for the type it was found for.
watch(mediaType, () => {
  listed.value = undefined;
  result.value = undefined;
  searching.value = undefined;
  chosen.value = new Map();
  ticked.value = new Set();
});

const selected = computed(() =>
  (listed.value?.folders ?? []).filter(
    ({ path }) => ticked.value.has(path) && chosen.value.has(path),
  ),
);

const add = async () => {
  if (selected.value.length === 0) return;
  busy.value = 'add';
  failure.value = undefined;
  try {
    result.value = await libraryImportApi.add({
      mediaType: mediaType.value,
      folders: selected.value.map(({ path }) => ({
        path,
        externalIds: chosen.value.get(path)?.externalIds ?? {},
      })),
    });
    const added = new Set(
      result.value.results.filter(({ status }) => status === 'added').map(({ path }) => path),
    );
    if (listed.value) {
      listed.value = {
        ...listed.value,
        folders: listed.value.folders.filter(({ path }) => !added.has(path)),
      };
    }
    ticked.value = new Set([...ticked.value].filter((path) => !added.has(path)));
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};

const added = computed(
  () => result.value?.results.filter(({ status }) => status === 'added') ?? [],
);
const failed = computed(
  () => result.value?.results.filter(({ status }) => status === 'failed') ?? [],
);
const filesRecorded = computed(() =>
  added.value.reduce((sum, { filesRecorded }) => sum + filesRecorded, 0),
);
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Library folders</h2></CardTitle>
      <CardDescription>
        Find folders already in a library folder that no title holds, and add them as titles.
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-5">
      <Alert class="border-brand/40">
        <ShieldCheckIcon class="text-brand" />
        <AlertTitle>Files stay where they are</AlertTitle>
        <AlertDescription>
          Adding a folder records its video files as downloaded. Nothing is moved, renamed or
          deleted. New downloads for the title go into the same library folder.
        </AlertDescription>
      </Alert>

      <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label class="flex flex-col gap-1 text-sm font-medium">
          Media type
          <NativeSelect v-model="mediaType" class="h-11 md:h-9" data-testid="media-type">
            <NativeSelectOption v-for="type in libraryImportTypes" :key="type" :value="type">
              {{ typeNames[type] }}
            </NativeSelectOption>
          </NativeSelect>
        </label>
        <Button class="h-11 md:h-9" :disabled="busy !== undefined" data-action="scan" @click="scan">
          <Spinner v-if="busy === 'scan'" />
          <FolderSearchIcon v-else />
          Find folders
        </Button>
      </div>

      <p v-if="failure" class="text-destructive text-sm" role="alert">{{ failure }}</p>

      <template v-if="listed">
        <p v-if="listed.mediaFolder === undefined" class="text-muted-foreground text-sm">
          {{ typeNames[mediaType] }} has no library folder yet. Choose one in Settings, Media
          folders.
        </p>
        <p
          v-else-if="listed.folders.length === 0"
          class="text-muted-foreground text-sm"
          data-testid="none"
        >
          Every folder in {{ listed.mediaFolder }} belongs to a title.
        </p>
        <ul v-else class="flex flex-col divide-y rounded-md border" data-testid="folders">
          <li
            v-for="folder in listed.folders"
            :key="folder.path"
            class="flex flex-col gap-2 p-3"
            :data-folder="folder.name"
          >
            <div class="flex items-start gap-3">
              <input
                type="checkbox"
                class="mt-1 size-5 md:size-4"
                :aria-label="`Add ${folder.name}`"
                :checked="ticked.has(folder.path)"
                :disabled="!chosen.has(folder.path)"
                @change="toggle(folder.path)"
              />
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="truncate font-medium">{{ folder.name }}</span>
                <span class="text-muted-foreground text-xs">
                  {{ folder.videoFiles }} video file{{ folder.videoFiles === 1 ? '' : 's' }},
                  {{ formatBytes(folder.sizeBytes) }}
                </span>
                <span class="text-sm" data-testid="match">
                  <template v-if="chosen.get(folder.path)">
                    Adds as {{ matchLabel(chosen.get(folder.path)!) }}
                  </template>
                  <span v-else class="text-muted-foreground">No match found</span>
                </span>
              </div>
              <Button
                variant="outline"
                class="h-11 md:h-9"
                data-action="change"
                @click="openSearch(folder.path, folder.title ?? folder.name)"
              >
                <SearchIcon />
                {{ chosen.has(folder.path) ? 'Change' : 'Find' }}
              </Button>
            </div>
            <form
              v-if="searching === folder.path"
              class="flex flex-col gap-2 sm:pl-8"
              @submit.prevent="runSearch"
            >
              <div class="flex gap-2">
                <Input
                  v-model="searchText"
                  class="h-11 md:h-9"
                  :aria-label="`Search for ${folder.name}`"
                />
                <Button type="submit" class="h-11 md:h-9">Search</Button>
              </div>
              <p v-if="searchFailure" class="text-muted-foreground text-sm">{{ searchFailure }}</p>
              <ul class="flex flex-col gap-1">
                <li v-for="one in searchResults" :key="JSON.stringify(one.externalIds)">
                  <Button
                    variant="ghost"
                    class="h-11 w-full justify-start md:h-9"
                    :disabled="one.library !== undefined"
                    @click="pick(folder.path, one)"
                  >
                    {{ matchLabel(one) }}
                    <span v-if="one.library" class="text-muted-foreground text-xs">
                      already in the library
                    </span>
                  </Button>
                </li>
              </ul>
            </form>
          </li>
        </ul>

        <Button
          v-if="listed.folders.length > 0"
          class="h-11 self-start md:h-9"
          :disabled="selected.length === 0 || busy !== undefined"
          data-action="add"
          @click="add"
        >
          <Spinner v-if="busy === 'add'" />
          Add {{ selected.length }} selected
        </Button>
      </template>

      <div v-if="result" class="flex flex-col gap-1 text-sm" role="status" data-testid="result">
        <p v-if="added.length > 0">
          Added {{ added.length }} title{{ added.length === 1 ? '' : 's' }} with
          {{ filesRecorded }} file{{ filesRecorded === 1 ? '' : 's' }}.
        </p>
        <p v-for="one in failed" :key="one.path" class="text-destructive">
          {{ nameOf(one.path) }}: {{ one.reason }}
        </p>
      </div>
    </CardContent>
  </Card>
</template>
