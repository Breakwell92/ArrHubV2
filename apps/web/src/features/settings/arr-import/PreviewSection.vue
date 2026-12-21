<script setup lang="ts">
import { computed } from 'vue';
import type { ArrImportItem } from './arr-import-api';

type Item = ArrImportItem & { year?: number };

/** One kind of thing in a dry run: what would be added or updated, then what is skipped and why. */
const props = defineProps<{ title: string; items: Item[] }>();

const added = computed(() => props.items.filter(({ action }) => action === 'add'));
const updated = computed(() => props.items.filter(({ action }) => action === 'update'));
const skipped = computed(() => props.items.filter(({ action }) => action === 'skip'));
const summary = computed(() =>
  [
    `${String(added.value.length)} to add`,
    updated.value.length > 0 && `${String(updated.value.length)} to update`,
    skipped.value.length > 0 && `${String(skipped.value.length)} skipped`,
  ]
    .filter(Boolean)
    .join(', '),
);
const label = (item: Item) =>
  item.year === undefined ? item.name : `${item.name} (${String(item.year)})`;
</script>

<template>
  <section v-if="items.length > 0" class="flex flex-col gap-1.5" :data-preview="title">
    <h3 class="text-sm font-semibold">
      {{ title }}
      <span class="font-normal text-muted-foreground">· {{ summary }}</span>
    </h3>
    <ul class="flex flex-col gap-0.5 text-sm">
      <li v-for="(item, index) in [...added, ...updated]" :key="`do-${index}`">
        {{ label(item)
        }}<span v-if="item.action === 'update'" class="text-muted-foreground"> (update)</span
        ><span v-if="item.reason" class="text-muted-foreground">: {{ item.reason }}</span>
      </li>
      <li v-for="(item, index) in skipped" :key="`skip-${index}`" class="text-muted-foreground">
        <s>{{ label(item) }}</s><template v-if="item.reason">: {{ item.reason }}</template>
      </li>
    </ul>
  </section>
</template>
