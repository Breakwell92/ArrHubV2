<script setup lang="ts">
import { computed } from 'vue';
import type { ArrImportItem } from './arr-import-api';

/** One kind of thing in a dry run: what would be added, then what would be skipped and why. */
const props = defineProps<{ title: string; items: (ArrImportItem & { year?: number })[] }>();

const added = computed(() => props.items.filter(({ action }) => action === 'add'));
const skipped = computed(() => props.items.filter(({ action }) => action === 'skip'));
const label = (item: ArrImportItem & { year?: number }) =>
  item.year === undefined ? item.name : `${item.name} (${String(item.year)})`;
</script>

<template>
  <section v-if="items.length > 0" class="flex flex-col gap-1.5" :data-preview="title">
    <h3 class="text-sm font-semibold">
      {{ title }}
      <span class="font-normal text-muted-foreground">
        · {{ added.length }} to add<template v-if="skipped.length > 0"
          >, {{ skipped.length }} skipped</template
        >
      </span>
    </h3>
    <ul class="flex flex-col gap-0.5 text-sm">
      <li v-for="item in added" :key="`add-${label(item)}`">{{ label(item) }}</li>
      <li v-for="item in skipped" :key="`skip-${label(item)}`" class="text-muted-foreground">
        <s>{{ label(item) }}</s><template v-if="item.reason">: {{ item.reason }}</template>
      </li>
    </ul>
  </section>
</template>
