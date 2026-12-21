<script setup lang="ts">
import type { LanguagePreference, LanguageSettings } from '@arrhub/contracts';
import { shallowRef, watch } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import LanguagePreferencePicker from '@/features/language-preferences/LanguagePreferencePicker.vue';
import { useLanguageSettingsStore } from '@/features/language-preferences/language-settings-store';
import { preferenceLabels } from '@/features/language-preferences/preferences';
import LoadState from '../_shared/LoadState.vue';
import { problemMessage } from '../_shared/problem';
import ReputationCard from './ReputationCard.vue';

/** The default language preferences, the confidence threshold, and reputation. Saved as changed. */
const store = useLanguageSettingsStore();
store.keepFresh();

const status = shallowRef('');
const save = async (change: Partial<LanguageSettings>, saved: string) => {
  status.value = 'Saving…';
  try {
    await store.update(change);
    status.value = saved;
  } catch (reason) {
    status.value = problemMessage(reason);
  }
};

const chooseDefault = (
  key: 'libraryDefault' | 'animeDefault',
  value: LanguagePreference | null,
) => {
  if (value === null || value === store.data?.[key]) return;
  const which = key === 'animeDefault' ? 'anime' : 'the library';
  void save({ [key]: value }, `Saved: ${preferenceLabels[value]} for ${which}.`);
};

// As a whole percentage while it is dragged. Saved when it is let go.
const thresholdPercent = shallowRef(80);
watch(
  () => store.data?.confidenceThreshold,
  (threshold) => {
    if (threshold !== undefined) thresholdPercent.value = Math.round(threshold * 100);
  },
  { immediate: true },
);
const saveThreshold = () => {
  const threshold = thresholdPercent.value / 100;
  if (threshold === store.data?.confidenceThreshold) return;
  void save(
    { confidenceThreshold: threshold },
    `Saved: ${String(thresholdPercent.value)}% confidence.`,
  );
};
</script>

<template>
  <div class="flex flex-col gap-4">
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <Card v-if="store.data">
        <CardHeader>
          <CardTitle><h2>Language</h2></CardTitle>
          <CardDescription>
            Which audio a new title asks for, unless you choose for the title itself.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-6">
          <LanguagePreferencePicker
            :model-value="store.data.libraryDefault"
            name="library-default"
            legend="Library default"
            description="For films and series."
            @update:model-value="chooseDefault('libraryDefault', $event)"
          />
          <LanguagePreferencePicker
            :model-value="store.data.animeDefault"
            name="anime-default"
            legend="Anime default"
            description="Anime starts on English preferred: a dub when there is one."
            @update:model-value="chooseDefault('animeDefault', $event)"
          />
          <Field>
            <div class="flex items-baseline justify-between gap-3">
              <FieldLabel for="confidence-threshold">Confidence threshold</FieldLabel>
              <output
                for="confidence-threshold"
                class="text-sm font-semibold tabular-nums"
                data-testid="threshold-value"
                >{{ thresholdPercent }}%</output
              >
            </div>
            <input
              id="confidence-threshold"
              v-model.number="thresholdPercent"
              type="range"
              min="50"
              max="99"
              step="1"
              class="h-11 w-full accent-primary"
              @change="saveThreshold"
            />
            <FieldDescription>
              How sure ArrHub must be of a release's audio. Below this it looks further, up to
              asking the AI, and treats the release as unsure if it still can't tell.
            </FieldDescription>
          </Field>
          <p role="status" class="text-sm text-muted-foreground empty:hidden">{{ status }}</p>
        </CardContent>
      </Card>
    </LoadState>
    <ReputationCard />
  </div>
</template>
