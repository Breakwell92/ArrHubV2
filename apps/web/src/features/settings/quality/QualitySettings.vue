<script setup lang="ts">
import type { QualityProfile, QualityProfileId } from '@arrhub/contracts';
import { PlusIcon } from '@lucide/vue';
import { computed, shallowRef, watchEffect } from 'vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { profileGroups } from '@/stores/quality-profiles';
import { mediaTypeNames, settingsMediaTypes } from '../_shared/media-types';
import LoadState from '../_shared/LoadState.vue';
import DefaultProfilesCard from './DefaultProfilesCard.vue';
import ProfileEditor from './ProfileEditor.vue';
import { useQualityStore } from './quality-store';

const store = useQualityStore();
store.keepFresh();

const profiles = computed(() => store.data?.profiles ?? []);
const qualities = computed(() => store.data?.qualities ?? []);
const groups = computed(() => profileGroups(profiles.value, settingsMediaTypes));

/** The profile being changed, or 'new' for one being made. */
const chosen = shallowRef<QualityProfileId | 'new' | ''>('');
watchEffect(() => {
  if (!store.data) return;
  const known = chosen.value === 'new' || profiles.value.some(({ id }) => id === chosen.value);
  if (!known) chosen.value = profiles.value[0]?.id ?? 'new';
});
const profile = computed(() => profiles.value.find(({ id }) => id === chosen.value));

const status = shallowRef('');
const onSaved = (saved: QualityProfile) => {
  store.keep(saved);
  chosen.value = saved.id;
  status.value = `Saved ${saved.name}.`;
};
const onRemoved = () => {
  if (profile.value) {
    status.value = `Deleted ${profile.value.name}.`;
    store.drop(profile.value.id);
  }
  chosen.value = '';
};
const choose = (value: unknown) => {
  status.value = '';
  if (typeof value === 'string') chosen.value = value as QualityProfileId;
};
</script>

<template>
  <div class="flex flex-col gap-4">
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <Card>
        <CardHeader>
          <CardTitle><h2>Quality and size</h2></CardTitle>
          <CardDescription>
            A profile says which qualities to grab, which to upgrade to, and how big a file may be.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-5">
          <div class="flex items-end gap-2">
            <Field class="min-w-0 flex-1">
              <FieldLabel for="profile-choice">Profile</FieldLabel>
              <NativeSelect
                id="profile-choice"
                :model-value="chosen"
                class="w-full [&_select]:h-11 md:[&_select]:h-9"
                @update:model-value="choose"
              >
                <NativeSelectOptGroup
                  v-for="group in groups"
                  :key="group.mediaType ?? 'other'"
                  :label="group.mediaType ? mediaTypeNames[group.mediaType] : 'Any type'"
                >
                  <NativeSelectOption
                    v-for="item in group.profiles"
                    :key="item.id"
                    :value="item.id"
                  >
                    {{ item.name }}
                  </NativeSelectOption>
                </NativeSelectOptGroup>
                <NativeSelectOption v-if="chosen === 'new'" value="new"
                  >New profile</NativeSelectOption
                >
              </NativeSelect>
            </Field>
            <Button
              variant="outline"
              class="h-11 md:h-9"
              :disabled="chosen === 'new'"
              @click="choose('new')"
            >
              <PlusIcon data-icon="inline-start" />
              New
            </Button>
          </div>
          <p role="status" class="text-sm text-muted-foreground empty:hidden">{{ status }}</p>
          <ProfileEditor
            :key="chosen"
            :profile
            :qualities
            @saved="onSaved"
            @removed="onRemoved"
            @cancel="chosen = ''"
          />
        </CardContent>
      </Card>
      <DefaultProfilesCard :profiles />
    </LoadState>
  </div>
</template>
