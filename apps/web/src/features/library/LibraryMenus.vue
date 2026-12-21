<script setup lang="ts">
import type { LibrarySection } from '@arrhub/contracts';
import { ArrowDownUpIcon, FunnelIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  filtersOf,
  type LibraryFilter,
  type LibrarySort,
  librarySorts,
  useSectionStore,
} from './library-store';

/** The sort and filter buttons beside the filter box. One is green while it isn't on its default. */
const props = defineProps<{ section: LibrarySection }>();
const view = defineModel<string>('view', { required: true });

const store = useSectionStore(props.section);
const filters = computed(() => filtersOf(props.section));
const views = [
  { value: 'grid', label: 'Posters' },
  { value: 'list', label: 'List' },
];

const sortLabel = computed(() => `Sort: ${store.sort.label}`);
const filterLabel = computed(() => `Filter by status: ${store.filter?.label ?? 'All'}`);

const buttonClass = (changed: boolean) => [
  'size-11 rounded-full md:size-9',
  changed && 'bg-primary/14 text-brand hover:bg-primary/20 hover:text-brand',
];
const itemClass = 'min-h-11 md:min-h-8';
</script>

<template>
  <div class="flex shrink-0 gap-1">
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button
          variant="ghost"
          size="icon"
          :class="buttonClass(store.sort.value !== 'title')"
          :aria-label="sortLabel"
          :title="sortLabel"
        >
          <ArrowDownUpIcon class="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-48">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label="Sort by"
          :model-value="store.sort.value"
          @update:model-value="store.change({ sort: $event as LibrarySort })"
        >
          <DropdownMenuRadioItem
            v-for="sort in librarySorts"
            :key="sort.value"
            :value="sort.value"
            :class="itemClass"
          >
            {{ sort.label }}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>View</DropdownMenuLabel>
        <DropdownMenuRadioGroup v-model="view" aria-label="View">
          <DropdownMenuRadioItem
            v-for="option in views"
            :key="option.value"
            :value="option.value"
            :class="itemClass"
          >
            {{ option.label }}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>

    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button
          variant="ghost"
          size="icon"
          :class="buttonClass(store.filter !== undefined)"
          :aria-label="filterLabel"
          :title="filterLabel"
        >
          <FunnelIcon class="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-48">
        <DropdownMenuLabel>Filter by status</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label="Filter by status"
          :model-value="store.filter?.value ?? 'all'"
          @update:model-value="store.change({ filter: $event as LibraryFilter })"
        >
          <DropdownMenuRadioItem value="all" :class="itemClass">All</DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            v-for="filter in filters"
            :key="filter.value"
            :value="filter.value"
            :class="itemClass"
          >
            {{ filter.label }}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
