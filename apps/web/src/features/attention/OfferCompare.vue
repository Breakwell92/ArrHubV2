<script setup lang="ts">
import type { ReleaseId } from '@arrhub/contracts';
import { DownloadIcon, SparklesIcon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import VerdictButton from '@/features/language-verdict/VerdictButton.vue';
import type { OfferView } from './items';

/**
 * The two releases nearest to the requirements, side by side, each with its own Grab, and the AI
 * model's one-line comparison of them under both.
 */
defineProps<{
  offers: OfferView[];
  comparison: string | undefined;
  /** The release being grabbed, or true while another action runs. */
  busy: ReleaseId | boolean;
}>();
const emit = defineEmits<{ grab: [releaseId: ReleaseId] }>();
</script>

<template>
  <div class="flex flex-col gap-2">
    <ul class="grid grid-cols-2 gap-2" aria-label="The nearest offers" data-testid="offers">
      <li
        v-for="offer in offers"
        :key="offer.releaseId"
        class="flex min-w-0 flex-col gap-2 rounded-lg bg-secondary/60 p-2.5"
        :data-offer="offer.releaseId"
      >
        <div class="flex flex-col gap-0.5">
          <p class="font-semibold" data-testid="quality">
            {{ offer.quality ?? 'Unknown quality' }}
          </p>
          <p class="text-sm tabular-nums" data-testid="size">
            {{ offer.size ?? '—' }}
          </p>
          <p
            v-if="offer.over"
            class="text-xs font-medium text-warning tabular-nums"
            data-testid="over"
          >
            {{ offer.over }}
          </p>
          <p v-if="offer.seeders !== undefined" class="text-xs text-muted-foreground tabular-nums">
            {{ offer.seeders }} seeders
          </p>
        </div>
        <VerdictButton
          v-if="offer.verdict"
          class="self-start"
          :verdict="offer.verdict"
          :match="offer.languageMatch"
          :release-name="offer.name"
          compact
        />
        <p class="line-clamp-2 text-xs break-all text-faint-foreground" :title="offer.name">
          {{ offer.name }}
        </p>
        <Button
          class="mt-auto h-11 w-full md:h-9"
          :disabled="busy !== false"
          :aria-label="`Grab ${offer.name}`"
          @click="emit('grab', offer.releaseId)"
        >
          <Spinner v-if="busy === offer.releaseId" data-icon="inline-start" />
          <DownloadIcon v-else data-icon="inline-start" />
          Grab
        </Button>
      </li>
    </ul>
    <p
      v-if="comparison"
      class="flex items-start gap-1.5 rounded-lg bg-primary/8 px-3 py-2 text-sm"
      data-testid="comparison"
    >
      <SparklesIcon class="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden="true" />
      <span><span class="sr-only">The AI model compares them: </span>{{ comparison }}</span>
    </p>
  </div>
</template>
