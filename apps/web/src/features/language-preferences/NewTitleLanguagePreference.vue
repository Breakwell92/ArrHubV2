<script setup lang="ts">
import type { LanguagePreference, MediaType } from '@arrhub/contracts';
import { computed } from 'vue';
import LanguagePreferencePicker from './LanguagePreferencePicker.vue';
import { useLanguageSettingsStore } from './language-settings-store';
import { defaultPreferenceFor } from './preferences';

/** The language preference for a title being added. Null leaves it on the default for its type. */
const preference = defineModel<LanguagePreference | null>({ required: true });
const props = defineProps<{ mediaType: MediaType }>();

const settings = useLanguageSettingsStore();
settings.keepFresh();
const typeDefault = computed(() =>
  settings.data ? defaultPreferenceFor(props.mediaType, settings.data) : undefined,
);
</script>

<template>
  <LanguagePreferencePicker
    v-model="preference"
    name="add-language"
    legend="Language"
    description="Which audio to grab. You can change it later."
    :default-preference="typeDefault"
    offer-default
  />
</template>
