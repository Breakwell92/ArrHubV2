<script setup lang="ts">
import { StarIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Badge } from '@/components/ui/badge';
import { matchLabels } from '@/features/language-verdict/verdict';
import VerdictBadge from '@/features/language-verdict/VerdictBadge.vue';
import type { ReleaseRef } from './tool-cards';

/** A shortlist from a search: each release's name, a few numbers, and its language. */
const props = defineProps<{ releases: ReleaseRef[] }>();

const matchTones = {
  match: 'bg-primary/14 text-brand',
  fallback: 'bg-warning/15 text-warning',
  no_match: 'bg-destructive/10 text-destructive',
};

const rows = computed(() =>
  props.releases.map((release) => ({
    ...release,
    facts: [
      release.quality,
      release.gb === undefined ? undefined : `${String(release.gb)} GB`,
      release.seeds === undefined ? undefined : `${String(release.seeds)} seeders`,
    ].filter((fact) => fact !== undefined),
  })),
);
</script>

<template>
  <div data-testid="release-card">
    <p v-if="rows.length === 0" class="text-muted-foreground">No releases yet.</p>
    <ul v-else class="flex flex-col divide-y divide-border">
      <li
        v-for="release in rows"
        :key="release.id"
        class="flex flex-col gap-1 py-2 first:pt-0 last:pb-0"
        data-testid="release-row"
        :data-release-id="release.id"
      >
        <span class="text-[13px] font-medium break-all" data-testid="release-name">
          {{ release.name }}
        </span>
        <span class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Badge v-if="release.picked" class="bg-primary/14 text-brand" data-testid="picked">
            <StarIcon data-icon="inline-start" aria-hidden="true" />
            Pick
          </Badge>
          <VerdictBadge
            v-if="release.verdict"
            :verdict="release.verdict"
            :match="release.match"
            compact
          />
          <Badge
            v-else-if="release.match"
            :class="matchTones[release.match]"
            data-testid="language-badge"
            :data-match="release.match"
          >
            {{ matchLabels[release.match] }}
          </Badge>
          <span v-for="fact in release.facts" :key="fact">{{ fact }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>
