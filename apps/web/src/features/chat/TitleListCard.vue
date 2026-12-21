<script setup lang="ts">
import type { TitleStatus } from '@arrhub/contracts';
import { ChevronRightIcon } from '@lucide/vue';
import { computed, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Skeleton } from '@/components/ui/skeleton';
import { mediaTypeLabels, titleStatuses } from '@/features/library/format';
import StatusBadge from '@/features/library/StatusBadge.vue';
import { useTitleNames } from './title-names';
import type { TitleRef } from './tool-cards';

/**
 * Titles from a tool result. The result has only ids, so the names come from the library, for
 * this card alone.
 */
const props = defineProps<{ titles: TitleRef[]; total?: number | undefined }>();

const { load, nameOf } = useTitleNames();
watch(
  () => props.titles.map((title) => title.titleId),
  (ids) => {
    load(ids);
  },
  { immediate: true },
);

const isStatus = (status: string | undefined): status is TitleStatus =>
  titleStatuses.some((one) => one === status);
const isMediaType = (type: string | undefined): type is keyof typeof mediaTypeLabels =>
  type !== undefined && type in mediaTypeLabels;

const rows = computed(() =>
  props.titles.map((title) => {
    const looked = nameOf(title.titleId);
    return {
      ...title,
      // A name in the result itself (an anime's AniList name) is as good.
      shownName: looked ?? title.name,
      loading: looked === undefined && title.name === undefined,
      typeLabel: isMediaType(title.mediaType) ? mediaTypeLabels[title.mediaType] : undefined,
      status: isStatus(title.status) ? title.status : undefined,
    };
  }),
);
const more = computed(() =>
  props.total !== undefined && props.total > props.titles.length
    ? props.total - props.titles.length
    : 0,
);
</script>

<template>
  <div class="flex flex-col" data-testid="title-card">
    <p v-if="rows.length === 0" class="text-muted-foreground">No titles.</p>
    <ul v-else class="flex flex-col divide-y divide-border">
      <li
        v-for="row in rows"
        :key="row.titleId"
        data-testid="title-row"
        :data-title-id="row.titleId"
      >
        <RouterLink
          :to="`/library/${row.titleId}`"
          class="flex min-h-11 items-center gap-2 py-1.5 hover:text-brand focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <Skeleton v-if="row.loading" class="h-4 w-32" />
            <span v-else class="truncate font-medium" data-testid="title-name">
              {{ row.shownName ?? 'Not in your library' }}
            </span>
            <span v-if="row.typeLabel" class="text-xs text-muted-foreground">
              {{ row.typeLabel }}
            </span>
          </span>
          <StatusBadge v-if="row.status" :status="row.status" />
          <ChevronRightIcon class="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
    <p v-if="more > 0" class="pt-1 text-xs text-muted-foreground">And {{ more }} more.</p>
  </div>
</template>
