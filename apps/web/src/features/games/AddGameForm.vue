<script setup lang="ts">
import type { GamePlatform, LibraryTitleDetail, MetadataResult } from '@arrhub/contracts';
import { PlusIcon } from '@lucide/vue';
import { computed, shallowRef, watchEffect } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';
import PlatformChooser from './PlatformChooser.vue';
import { isAdmin } from '@/stores/session';

/** The choices for adding a game: the platforms it is wanted on, its folder, and monitoring. */
const props = defineProps<{ result: MetadataResult }>();
const emit = defineEmits<{ added: [title: LibraryTitleDetail] }>();

const options = useLibraryOptionsStore();
options.keepFresh();
const folders = computed(() => options.foldersFor('game'));

const platforms = shallowRef<GamePlatform[]>([]);
const rootFolder = shallowRef('');
const monitored = shallowRef(true);
const searchNow = shallowRef(true);
watchEffect(() => {
  if (rootFolder.value === '') rootFolder.value = folders.value[0] ?? '';
});

const attempted = shallowRef(false);
const adding = shallowRef(false);
const error = shallowRef<string>();

const add = async () => {
  attempted.value = true;
  if (platforms.value.length === 0) return;
  adding.value = true;
  error.value = undefined;
  try {
    const { mediaType, externalIds } = props.result;
    const title = await api.library.add({
      body: {
        mediaType,
        externalIds,
        platforms: platforms.value,
        monitored: monitored.value,
        searchNow: monitored.value && searchNow.value,
        ...(rootFolder.value && { rootFolder: rootFolder.value }),
      },
    });
    emit('added', title);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : 'It could not be added';
  } finally {
    adding.value = false;
  }
};
</script>

<template>
  <form class="flex flex-col gap-5" novalidate @submit.prevent="add">
    <FieldGroup class="gap-5">
      <Field :data-invalid="(attempted && platforms.length === 0) || undefined">
        <span id="add-platforms" class="text-sm font-medium">Platforms</span>
        <FieldDescription>Each one is searched for and downloaded on its own.</FieldDescription>
        <PlatformChooser v-model="platforms" labelledby="add-platforms" />
        <FieldError v-if="attempted && platforms.length === 0">
          Choose at least one platform.
        </FieldError>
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
          There is no games folder yet. Add one in Settings.
        </FieldDescription>
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="add-monitored">Monitored</FieldLabel>
          <FieldDescription>Look for each platform until it has a file.</FieldDescription>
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
      Add to library
    </Button>
  </form>
</template>
