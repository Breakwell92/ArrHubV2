<script setup lang="ts">
import type { ReleaseId } from '@arrhub/contracts';
import { DownloadIcon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import VerdictButton from '@/features/language-verdict/VerdictButton.vue';
import { describeOffer, type OfferView } from './items';

/** The shortlist the AI model would have picked from, best score first, each a one-tap Grab. */
defineProps<{
  offers: OfferView[];
  /** The release being grabbed, or true while another action runs. */
  busy: ReleaseId | boolean;
}>();
const emit = defineEmits<{ grab: [releaseId: ReleaseId] }>();
</script>

<template>
  <ol
    class="flex flex-col divide-y divide-border/60 overflow-hidden rounded-lg ring-1 ring-foreground/10"
    aria-label="Shortlist"
    data-testid="shortlist"
  >
    <li
      v-for="offer in offers"
      :key="offer.releaseId"
      class="flex items-center gap-2 px-2.5 py-2"
      :data-offer="offer.releaseId"
    >
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-bold tabular-nums"
        :aria-label="`Score ${String(offer.score)}`"
      >
        {{ offer.score }}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="line-clamp-2 text-xs font-medium break-all" :title="offer.name">
          {{ offer.name }}
        </p>
        <div class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <VerdictButton
            v-if="offer.verdict"
            :verdict="offer.verdict"
            :match="offer.languageMatch"
            :release-name="offer.name"
            compact
          />
          <span class="tabular-nums">{{ describeOffer(offer) }}</span>
          <span v-if="!offer.meetsRequirements" class="text-warning">Misses a requirement</span>
        </div>
      </div>
      <Button
        class="h-11 shrink-0 md:h-8"
        variant="outline"
        :disabled="busy !== false"
        :aria-label="`Grab ${offer.name}`"
        @click="emit('grab', offer.releaseId)"
      >
        <Spinner v-if="busy === offer.releaseId" data-icon="inline-start" />
        <DownloadIcon v-else data-icon="inline-start" />
        Grab
      </Button>
    </li>
  </ol>
</template>
