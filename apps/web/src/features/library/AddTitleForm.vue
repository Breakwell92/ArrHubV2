<script setup lang="ts">
import type {
  LanguagePreference,
  LibraryTitleDetail,
  MetadataResult,
  QualityProfileId,
} from '@arrhub/contracts';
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
import ToggleSwitch from './ToggleSwitch.vue';
import NewTitleLanguagePreference from '@/features/language-preferences/NewTitleLanguagePreference.vue';
import { profilesFor } from '@/stores/quality-profiles';
import { useLibraryOptionsStore } from './options-store';
import { isAdmin } from '@/stores/session';

/**
 * The choices for adding one title: quality profile, folder, monitoring, searching now and the
 * language preference.
 */
const props = defineProps<{ result: MetadataResult }>();
const emit = defineEmits<{ added: [title: LibraryTitleDetail] }>();

const options = useLibraryOptionsStore();
options.keepFresh();

const profiles = computed(() => profilesFor(options.data?.profiles ?? [], props.result.mediaType));
const folders = computed(() => options.foldersFor(props.result.mediaType));

const qualityProfileId = shallowRef<QualityProfileId | ''>('');
const rootFolder = shallowRef('');
const monitored = shallowRef(true);
const searchNow = shallowRef(true);
// Null follows the default for the media type.
const languagePreference = shallowRef<LanguagePreference | null>(null);

// The defaults for the media type, once the options are in.
watchEffect(() => {
  const data = options.data;
  if (!data) return;
  const defaults = data.defaultQualityProfiles;
  if (qualityProfileId.value === '' && defaults) {
    // The saved default, unless that profile is gone.
    const saved = defaults[props.result.mediaType];
    const fallback = profiles.value.find(({ id }) => id === saved) ?? profiles.value[0];
    qualityProfileId.value = fallback?.id ?? '';
  }
  if (rootFolder.value === '') rootFolder.value = folders.value[0] ?? '';
});

const adding = shallowRef(false);
const error = shallowRef<string>();

const add = async () => {
  adding.value = true;
  error.value = undefined;
  try {
    const { mediaType, externalIds } = props.result;
    const title = await api.library.add({
      body: {
        mediaType,
        externalIds,
        monitored: monitored.value,
        searchNow: monitored.value && searchNow.value,
        ...(qualityProfileId.value && { qualityProfileId: qualityProfileId.value }),
        ...(rootFolder.value && { rootFolder: rootFolder.value }),
        ...(languagePreference.value && { languagePreference: languagePreference.value }),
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
  <form class="flex flex-col gap-5" @submit.prevent="add">
    <FieldGroup class="gap-5">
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
          There is no media folder for this type yet. Add one in Settings.
        </FieldDescription>
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="add-monitored">Monitored</FieldLabel>
          <FieldDescription>Look for what is missing, and for upgrades.</FieldDescription>
        </FieldContent>
        <ToggleSwitch id="add-monitored" v-model="monitored" />
      </Field>
      <Field orientation="horizontal" :data-disabled="!monitored || undefined">
        <FieldContent>
          <FieldLabel for="add-search">Search now</FieldLabel>
          <FieldDescription>Start looking for a download straight away.</FieldDescription>
        </FieldContent>
        <ToggleSwitch id="add-search" v-model="searchNow" :disabled="!monitored" />
      </Field>
      <NewTitleLanguagePreference v-model="languagePreference" :media-type="result.mediaType" />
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
