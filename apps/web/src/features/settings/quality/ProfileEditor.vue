<script setup lang="ts">
import type { Quality, QualityProfile } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { SaveIcon, Trash2Icon } from '@lucide/vue';
import { computed, ref, shallowRef } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import ToggleSwitch from '../_shared/SettingsSwitch.vue';
import { mediaTypeNames, qualityMediaTypes } from '../_shared/media-types';
import { problemMessage } from '../_shared/problem';
import {
  type ProfileForm,
  profileProblems,
  qualitiesFor,
  setAllowed,
  setMediaType,
  toProfileBody,
  toProfileForm,
} from './profile-form';
import SizeLimitRow from './SizeLimitRow.vue';

/** Changes one quality profile, or makes a new one when `profile` is left out. */
const props = defineProps<{ profile?: QualityProfile; qualities: Quality[] }>();
const emit = defineEmits<{ saved: [profile: QualityProfile]; removed: []; cancel: [] }>();

const form = ref(toProfileForm(props.profile, props.qualities));
const qualityNamed = (name: string) => props.qualities.find((quality) => quality.name === name);
// Only those the profile's type can have: music's for music, video ones for the rest.
const shownQualities = computed(() => qualitiesFor(props.qualities, form.value.mediaType));
const mediaType = computed({
  get: () => form.value.mediaType,
  set: (value: ProfileForm['mediaType']) => {
    form.value = setMediaType(form.value, value, props.qualities);
  },
});

const allowed = computed({
  get: () => form.value.allowedQualities,
  set: (names: string[]) => {
    form.value = setAllowed(form.value, names, props.qualities);
  },
});
const chooseAllowed = (value: unknown) => {
  if (Array.isArray(value)) allowed.value = value.filter((name) => typeof name === 'string');
};

const attempted = shallowRef(false);
const problems = computed(() => profileProblems(form.value));
const shownProblem = (field: string) => (attempted.value ? problems.value[field] : undefined);

const saving = shallowRef(false);
const failure = shallowRef<string>();
const save = async () => {
  attempted.value = true;
  if (Object.keys(problems.value).length > 0) return;
  saving.value = true;
  failure.value = undefined;
  try {
    const body = toProfileBody(form.value);
    const saved = props.profile
      ? await api.quality.updateProfile({
          params: { qualityProfileId: props.profile.id },
          body: {
            ...body,
            ...(!body.upgradeUntilQuality && { upgradeUntilQuality: null }),
            ...(!body.mediaType && { mediaType: null }),
          },
        })
      : await api.quality.createProfile({ body });
    emit('saved', saved);
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

const confirmingRemove = shallowRef(false);
const removing = shallowRef(false);
const removeFailure = shallowRef<string>();
const remove = async () => {
  if (!props.profile) return;
  removing.value = true;
  removeFailure.value = undefined;
  try {
    await api.quality.removeProfile({ params: { qualityProfileId: props.profile.id } });
    confirmingRemove.value = false;
    emit('removed');
  } catch (reason) {
    removeFailure.value =
      reason instanceof ApiError && reason.status === 409
        ? 'Titles still use this profile. Give them another profile first.'
        : problemMessage(reason);
  } finally {
    removing.value = false;
  }
};
</script>

<template>
  <form class="flex flex-col gap-6" novalidate @submit.prevent="save">
    <FieldGroup class="gap-5">
      <Field :data-invalid="!!shownProblem('name') || undefined">
        <FieldLabel for="profile-name">Name</FieldLabel>
        <Input
          id="profile-name"
          v-model="form.name"
          class="h-11 md:h-9"
          :aria-invalid="!!shownProblem('name') || undefined"
        />
        <FieldError v-if="shownProblem('name')">{{ shownProblem('name') }}</FieldError>
      </Field>

      <Field>
        <FieldLabel for="profile-media-type">For</FieldLabel>
        <NativeSelect
          id="profile-media-type"
          v-model="mediaType"
          class="w-full [&_select]:h-11 md:[&_select]:h-9"
        >
          <NativeSelectOption value="">Any type</NativeSelectOption>
          <NativeSelectOption v-for="type in qualityMediaTypes" :key="type" :value="type">
            {{ mediaTypeNames[type] }}
          </NativeSelectOption>
        </NativeSelect>
        <FieldDescription
          >Titles of this type can pick it. Any type shows it for all.</FieldDescription
        >
      </Field>

      <FieldSet>
        <FieldLegend id="allowed-label">Allowed qualities</FieldLegend>
        <FieldDescription>Worst first. Releases in any other quality are skipped.</FieldDescription>
        <ToggleGroup
          type="multiple"
          variant="outline"
          :spacing="2"
          :model-value="allowed"
          aria-labelledby="allowed-label"
          class="flex-wrap"
          @update:model-value="chooseAllowed"
        >
          <ToggleGroupItem
            v-for="quality in shownQualities"
            :key="quality.name"
            :value="quality.name"
            class="h-11 px-3 text-muted-foreground md:h-8 data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand"
          >
            {{ quality.name }}
          </ToggleGroupItem>
        </ToggleGroup>
        <FieldError v-if="shownProblem('allowedQualities')">
          {{ shownProblem('allowedQualities') }}
        </FieldError>
      </FieldSet>

      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel for="profile-upgrades">Upgrades</FieldLabel>
          <FieldDescription
            >Replace a file when a better allowed quality turns up.</FieldDescription
          >
        </FieldContent>
        <ToggleSwitch id="profile-upgrades" v-model="form.allowUpgrades" />
      </Field>
      <Field v-if="form.allowUpgrades && form.allowedQualities.length > 0">
        <FieldLabel for="profile-until">Upgrade until</FieldLabel>
        <NativeSelect
          id="profile-until"
          v-model="form.upgradeUntilQuality"
          class="w-full [&_select]:h-11 md:[&_select]:h-9"
        >
          <NativeSelectOption v-for="name in form.allowedQualities" :key="name" :value="name">
            {{ name }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
    </FieldGroup>

    <!-- Music has no running time, so its sizes aren't checked. -->
    <section
      v-if="form.sizeLimits.length > 0 && form.mediaType !== 'music'"
      aria-labelledby="sizes-label"
    >
      <h3 id="sizes-label" class="text-sm font-semibold">Sizes</h3>
      <p class="text-sm text-muted-foreground">
        In MB per minute, so one limit fits a film and an episode. The thumbs are the smallest, the
        preferred and the largest size. At the far right there is no limit.
      </p>
      <div class="divide-y">
        <SizeLimitRow
          v-for="(limit, index) in form.sizeLimits"
          :key="limit.quality"
          :model-value="limit"
          :quality="qualityNamed(limit.quality)"
          @update:model-value="form.sizeLimits[index] = $event"
        />
      </div>
    </section>

    <Alert v-if="failure" variant="destructive" role="alert">
      <AlertDescription>{{ failure }}</AlertDescription>
    </Alert>

    <div class="flex flex-wrap gap-2">
      <Button type="submit" class="h-11 md:h-9" :disabled="saving">
        <Spinner v-if="saving" data-icon="inline-start" />
        <SaveIcon v-else data-icon="inline-start" />
        {{ profile ? 'Save profile' : 'Create profile' }}
      </Button>
      <Button
        v-if="!profile"
        type="button"
        variant="ghost"
        class="h-11 md:h-9"
        @click="emit('cancel')"
      >
        Cancel
      </Button>
      <Button
        v-if="profile"
        type="button"
        variant="ghost"
        class="ml-auto h-11 text-destructive md:h-9"
        @click="confirmingRemove = true"
      >
        <Trash2Icon data-icon="inline-start" />
        Delete
      </Button>
    </div>

    <AlertDialog
      :open="confirmingRemove"
      @update:open="(open) => !removing && (confirmingRemove = open)"
    >
      <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {{ profile?.name }}?</AlertDialogTitle>
          <AlertDialogDescription>
            Only a profile that no title uses can be deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p v-if="removeFailure" role="alert" class="text-sm text-destructive">
          {{ removeFailure }}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="removing">Cancel</AlertDialogCancel>
          <Button variant="destructive" :disabled="removing" @click="remove">
            <Spinner v-if="removing" data-icon="inline-start" />
            Delete profile
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </form>
</template>
