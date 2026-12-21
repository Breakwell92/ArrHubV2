<script setup lang="ts">
import type { LanguagePreference, LibraryTitleDetail } from '@arrhub/contracts';
import { RefreshCwIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { problemMessage } from '@/features/settings/_shared/problem';
import LanguagePreferencePicker from './LanguagePreferencePicker.vue';
import { useLanguageSettingsStore } from './language-settings-store';
import { defaultPreferenceFor, preferenceLabels } from './preferences';

/**
 * A title's language preference, saved as soon as it is chosen. Saving never downloads anything,
 * so when the title has files it offers to check them against the new preference.
 */
const props = defineProps<{
  title: Pick<LibraryTitleDetail, 'id' | 'mediaType' | 'languagePreference' | 'files'>;
}>();
const emit = defineEmits<{ saved: [preference: LanguagePreference | null] }>();

const settings = useLanguageSettingsStore();
settings.keepFresh();
const typeDefault = computed(() =>
  settings.data ? defaultPreferenceFor(props.title.mediaType, settings.data) : undefined,
);

const chosen = shallowRef<LanguagePreference | null>(props.title.languagePreference ?? null);
watch(
  () => props.title.languagePreference,
  (saved) => {
    chosen.value = saved ?? null;
  },
);

type Offer = 'none' | 'offered' | 'checking' | 'started';
const saving = shallowRef(false);
const error = shallowRef<string>();
const status = shallowRef('');
const offer = shallowRef<Offer>('none');

const save = async (preference: LanguagePreference | null) => {
  const before = props.title.languagePreference ?? null;
  chosen.value = preference;
  if (preference === before) return;
  saving.value = true;
  error.value = undefined;
  status.value = 'Saving…';
  try {
    await api.language.setTitlePreference({
      params: { titleId: props.title.id },
      body: { preference },
    });
    status.value = `Saved: ${preference ? preferenceLabels[preference] : 'the default'}.`;
    offer.value = props.title.files.length > 0 ? 'offered' : 'none';
    emit('saved', preference);
  } catch (reason) {
    chosen.value = before;
    status.value = '';
    error.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

const recheck = async () => {
  offer.value = 'checking';
  error.value = undefined;
  try {
    await api.language.recheckTitle({ params: { titleId: props.title.id } });
    offer.value = 'started';
  } catch (reason) {
    offer.value = 'offered';
    error.value = problemMessage(reason);
  }
};

const fileCount = computed(() => {
  const count = props.title.files.length;
  return count === 1 ? 'its file' : `its ${String(count)} files`;
});
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="title-language-preference">
    <LanguagePreferencePicker
      :model-value="chosen"
      :name="`language-${title.id}`"
      legend="Language"
      description="Which audio to grab for this title."
      :default-preference="typeDefault"
      offer-default
      :disabled="saving"
      @update:model-value="save"
    />
    <p role="status" class="text-xs text-muted-foreground empty:hidden">{{ status }}</p>
    <Alert v-if="error" variant="destructive" role="alert">
      <AlertTitle>Couldn't save that</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>
    <Alert v-if="offer === 'offered' || offer === 'checking'" data-testid="recheck-offer">
      <RefreshCwIcon />
      <AlertTitle>Check the files again?</AlertTitle>
      <AlertDescription class="flex flex-col items-start gap-3">
        This title already has {{ fileCount }}. ArrHub can check them against the new preference.
        Nothing is downloaded.
        <div class="flex flex-wrap gap-2">
          <Button class="h-11 md:h-9" :disabled="offer === 'checking'" @click="recheck">
            <Spinner v-if="offer === 'checking'" data-icon="inline-start" />
            Re-check files
          </Button>
          <Button variant="ghost" class="h-11 md:h-9" @click="offer = 'none'">Not now</Button>
        </div>
      </AlertDescription>
    </Alert>
    <Alert v-else-if="offer === 'started'" role="status">
      <RefreshCwIcon />
      <AlertTitle>Re-checking in the background</AlertTitle>
      <AlertDescription>Each file shows its result when its check is done.</AlertDescription>
    </Alert>
  </div>
</template>
