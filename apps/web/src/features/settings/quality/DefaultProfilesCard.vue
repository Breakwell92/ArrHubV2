<script setup lang="ts">
import type { QualityProfile, QualityProfileId } from '@arrhub/contracts';
import { shallowRef } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useGeneralSettingsStore } from '../_shared/general-settings-store';
import LoadState from '../_shared/LoadState.vue';
import { mediaTypeNames, qualityMediaTypes, type QualityMediaType } from '../_shared/media-types';
import { problemMessage } from '../_shared/problem';
import { profilesFor } from '@/stores/quality-profiles';

/** Which profile a new title gets for each media type. Saved as soon as it is chosen. */
const props = defineProps<{ profiles: QualityProfile[] }>();

const settings = useGeneralSettingsStore();
settings.keepFresh();

const status = shallowRef('');
const choose = async (mediaType: QualityMediaType, value: unknown) => {
  const profileId = typeof value === 'string' && value !== '' ? (value as QualityProfileId) : null;
  status.value = 'Saving…';
  try {
    await settings.update({ defaultQualityProfiles: { [mediaType]: profileId } });
    status.value = `Saved the default for ${mediaTypeNames[mediaType].toLowerCase()}.`;
  } catch (reason) {
    status.value = problemMessage(reason);
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Defaults</h2></CardTitle>
      <CardDescription
        >The profile a new title gets. You can change it for each title.</CardDescription
      >
    </CardHeader>
    <CardContent class="flex flex-col gap-3">
      <LoadState :state="settings.state" :error="settings.error" @retry="settings.refresh">
        <FieldGroup class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field v-for="mediaType in qualityMediaTypes" :key="mediaType">
            <FieldLabel :for="`default-profile-${mediaType}`">{{
              mediaTypeNames[mediaType]
            }}</FieldLabel>
            <NativeSelect
              :id="`default-profile-${mediaType}`"
              :model-value="settings.data?.defaultQualityProfiles[mediaType] ?? ''"
              class="w-full [&_select]:h-11 md:[&_select]:h-9"
              @update:model-value="choose(mediaType, $event)"
            >
              <NativeSelectOption value="">None</NativeSelectOption>
              <NativeSelectOption
                v-for="profile in profilesFor(props.profiles, mediaType)"
                :key="profile.id"
                :value="profile.id"
              >
                {{ profile.name }}
              </NativeSelectOption>
            </NativeSelect>
          </Field>
        </FieldGroup>
        <p role="status" class="text-sm text-muted-foreground">{{ status }}</p>
      </LoadState>
    </CardContent>
  </Card>
</template>
