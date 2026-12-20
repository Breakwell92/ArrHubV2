<script setup lang="ts">
import type { LanguagePreference } from '@arrhub/contracts';
import { LanguagesIcon } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';

/**
 * Where the language preference control goes. DEV-371 (phase 2) replaces this with the real one,
 * which saves through `language.setTitlePreference`. Until then it only shows what is set.
 */
defineProps<{ preference?: LanguagePreference | undefined }>();

const labels: Record<LanguagePreference, string> = {
  english_required: 'English required',
  english_preferred: 'English preferred',
  original_preferred: 'Original preferred',
  any: 'Any language',
};
</script>

<template>
  <div class="flex min-h-11 items-center gap-3" data-testid="language-preference-slot">
    <LanguagesIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="font-medium">Language</span>
      <span class="text-xs text-muted-foreground">Choosing the dub comes in a later update.</span>
    </div>
    <Badge variant="secondary">{{ preference ? labels[preference] : 'Library default' }}</Badge>
  </div>
</template>
