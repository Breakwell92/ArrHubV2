<script setup lang="ts">
import type { MetadataResult } from '@arrhub/contracts';
import { CircleCheckIcon, PlusIcon } from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { mediaTypeLabels } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import { keyOf, useDiscoverStore } from './discover-store';
import AskButton from '@/features/requests/AskButton.vue';
import { detailPath } from './links';
import { isAdmin } from '@/stores/session';

/**
 * A poster in a row. Tapping it opens the title's detail view, or the library title when there is
 * none. The plus adds it straight away with the default settings.
 */
const props = defineProps<{ result: MetadataResult }>();

const store = useDiscoverStore();

const library = computed(() => store.libraryOf(props.result));
const outcome = computed(() => store.outcomes[keyOf(props.result)]);

type Standing = 'owned' | 'wanted' | 'unmonitored' | 'new';
const standing = computed<Standing>(() => {
  switch (library.value?.status) {
    case 'downloaded':
      return 'owned';
    case 'wanted':
      return 'wanted';
    case 'missing':
      return 'unmonitored';
    default:
      return 'new';
  }
});
const standings: Record<Standing, { label: string; dot: string; description: string }> = {
  owned: { label: 'Owned', dot: 'bg-primary', description: 'In the library, with a file.' },
  wanted: { label: 'Wanted', dot: 'bg-warning', description: 'In the library, and looked for.' },
  unmonitored: {
    label: 'In library',
    dot: 'bg-faint-foreground',
    description: 'In the library, and not monitored.',
  },
  new: {
    label: 'New',
    dot: 'border border-muted-foreground',
    description: 'Not in the library yet.',
  },
};

const to = computed(() => {
  const path = detailPath(props.result);
  if (path) return path;
  return library.value ? `/library/${library.value.titleId}` : undefined;
});

const detail = computed(() =>
  [props.result.year, mediaTypeLabels[props.result.mediaType]].filter(Boolean).join(' · '),
);
</script>

<template>
  <li class="relative w-30 shrink-0 snap-start md:w-36" :data-card="standing">
    <component
      :is="to ? RouterLink : 'div'"
      v-bind="to ? { to } : {}"
      class="group flex w-full min-w-0 flex-col gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      :class="to && 'cursor-pointer'"
    >
      <PosterImage :src="result.posterUrl" class="transition-colors group-hover:border-brand/50">
        <span
          class="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-background/85 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-sm"
          :title="standings[standing].description"
        >
          <span class="size-1.5 rounded-full" :class="standings[standing].dot" aria-hidden="true" />
          {{ standings[standing].label }}
        </span>
      </PosterImage>
      <span class="flex h-10 flex-col px-0.5">
        <span class="truncate text-[13px] font-medium">{{ result.title }}</span>
        <span
          v-if="outcome?.state === 'added'"
          class="flex items-center gap-1 truncate text-xs text-brand"
        >
          <CircleCheckIcon class="size-3" aria-hidden="true" />
          Added
        </span>
        <span
          v-else-if="outcome?.state === 'failed'"
          class="truncate text-xs text-destructive"
          :title="outcome.reason"
        >
          {{ outcome.reason }}
        </span>
        <span v-else class="truncate text-xs text-muted-foreground">{{ detail }}</span>
      </span>
    </component>

    <Button
      v-if="!library && isAdmin"
      size="icon"
      variant="secondary"
      class="absolute top-1.5 right-1.5 rounded-full bg-background/85 shadow-sm backdrop-blur-sm hover:bg-background"
      :aria-label="`Add ${result.title}`"
      :disabled="outcome?.state === 'adding'"
      @click="store.quickAdd(result)"
    >
      <Spinner v-if="outcome?.state === 'adding'" />
      <PlusIcon v-else />
    </Button>
    <div v-else-if="!library" class="absolute top-1.5 right-1.5">
      <AskButton :result compact />
    </div>
    <span class="sr-only" aria-live="polite">
      <template v-if="outcome?.state === 'added'">{{ result.title }} added</template>
      <template v-else-if="outcome?.state === 'failed'">
        {{ result.title }} was not added: {{ outcome.reason }}
      </template>
    </span>
  </li>
</template>
