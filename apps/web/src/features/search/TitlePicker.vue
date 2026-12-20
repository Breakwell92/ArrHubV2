<script setup lang="ts">
import { ChevronRightIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useResource } from '@/stores/_base/resource';

/** Without a title to search for, the library's titles to choose from. */
const library = useResource(
  (signal) => api.library.list({ query: { pageSize: 200, sort: 'title' }, signal }),
  { isEmpty: ({ items }) => items.length === 0 },
);
library.keepFresh();
</script>

<template>
  <section class="flex flex-col gap-3" aria-labelledby="picker-heading">
    <h2 id="picker-heading" class="text-sm text-muted-foreground">
      Choose a title to see every release for it.
    </h2>
    <div v-if="library.state.value === 'loading'" class="flex flex-col gap-2">
      <Skeleton v-for="n in 4" :key="n" class="h-14 w-full" />
    </div>
    <div
      v-else-if="library.state.value === 'error'"
      class="flex items-center gap-3 text-sm text-destructive"
      role="alert"
    >
      The library didn't load.
      <Button variant="outline" size="sm" @click="library.refresh()">Try again</Button>
    </div>
    <p v-else-if="library.state.value === 'empty'" class="text-sm text-muted-foreground">
      The library is empty. Add a title from Discover first.
    </p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="title in library.data.value?.items" :key="title.id">
        <RouterLink
          :to="{ name: 'search', query: { titleId: title.id } }"
          class="flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent"
        >
          <span class="h-12 w-8 shrink-0 overflow-hidden rounded bg-secondary">
            <img
              v-if="title.posterUrl"
              :src="api.url(title.posterUrl)"
              alt=""
              loading="lazy"
              class="size-full object-cover"
            />
          </span>
          <span class="min-w-0 flex-1 truncate font-medium">{{ title.title }}</span>
          <span v-if="title.year" class="text-sm text-muted-foreground">{{ title.year }}</span>
          <ChevronRightIcon class="size-4 text-faint-foreground" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
  </section>
</template>
