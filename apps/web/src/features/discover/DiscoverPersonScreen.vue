<script setup lang="ts">
import type { DiscoverProvider } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { ChevronLeftIcon, RotateCwIcon, SearchXIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import { useResource } from '@/stores/_base/resource';
import DiscoverCard from './DiscoverCard.vue';
import DiscoverRow from './DiscoverRow.vue';
import { keyOf } from './discover-store';
import { useGoBack } from './go-back';
import TmdbNotice from './TmdbNotice.vue';

/**
 * A person: their photo, a short biography, what they are known for, then the rest of their
 * titles, newest first. Each title opens its detail view. Display only.
 */
const props = defineProps<{ provider: string; id: string }>();

const params = computed(() => ({ provider: props.provider as DiscoverProvider, id: props.id }));
const view = useResource((signal) => api.metadata.person({ params: params.value, signal }));
// A long biography is cut to a few lines until asked for.
const expanded = shallowRef(false);
view.keepFresh();
watch(params, () => {
  expanded.value = false;
  void view.refresh();
});

const person = computed(() => view.data.value);
const problem = computed(() =>
  view.error.value instanceof ApiError ? view.error.value.status : undefined,
);
const noKey = computed(() => problem.value === 503 && params.value.provider === 'tmdb');

watch(
  () => person.value?.name,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
  { immediate: true },
);

const knownFor = computed(() =>
  (person.value?.credits ?? []).filter((credit) => credit.knownFor).map(({ item }) => item),
);
const others = computed(() => (person.value?.credits ?? []).filter((credit) => !credit.knownFor));
const facts = computed(() => {
  const value = person.value;
  if (!value) return [];
  return [value.department, value.birthday && `Born ${formatDate(value.birthday)}`].filter(
    (fact) => fact !== undefined && fact !== '',
  );
});

const long = computed(() => (person.value?.biography?.length ?? 0) > 320);

const goBack = useGoBack();
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-5 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-6 md:px-8 md:pt-5 md:pb-8"
  >
    <div>
      <Button variant="ghost" class="-ml-2.5 text-muted-foreground" @click="goBack">
        <ChevronLeftIcon data-icon="inline-start" />
        Back
      </Button>
    </div>

    <div v-if="view.state.value === 'loading'" class="flex gap-4" aria-busy="true">
      <Skeleton class="aspect-2/3 w-28 shrink-0 rounded-md md:w-40" />
      <div class="flex flex-1 flex-col gap-3">
        <Skeleton class="h-7 w-1/2" />
        <Skeleton class="h-16 w-full" />
      </div>
    </div>

    <TmdbNotice
      v-else-if="noKey"
      :unavailable="[{ mediaType: 'film', reason: 'tmdb_key_missing' }]"
    />

    <Empty v-else-if="problem === 404">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">No such person</h1>
        <EmptyDescription>The provider doesn't know them.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/discover">Go to Discover</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="view.state.value === 'error' || !person">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This page didn't load</h1>
        <EmptyDescription>The metadata provider may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="view.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section class="flex gap-4 md:gap-7" aria-labelledby="discover-person-name">
        <PosterImage
          :src="person.photoUrl"
          :alt="`${person.name}`"
          eager
          class="w-28 shrink-0 self-start sm:w-36 md:w-40"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <h1 id="discover-person-name" class="text-[22px] leading-tight font-bold md:text-3xl">
            {{ person.name }}
          </h1>
          <p v-if="facts.length > 0" class="text-sm text-muted-foreground">
            {{ facts.join(' · ') }}
          </p>
          <div v-if="person.biography" class="flex max-w-prose flex-col items-start gap-1">
            <p
              class="text-sm leading-relaxed whitespace-pre-line text-muted-foreground"
              :class="long && !expanded && 'line-clamp-5'"
            >
              {{ person.biography }}
            </p>
            <Button
              v-if="long"
              variant="link"
              class="h-auto px-0 pointer-coarse:min-h-11"
              :aria-expanded="expanded"
              @click="expanded = !expanded"
            >
              {{ expanded ? 'Less' : 'More' }}
            </Button>
          </div>
        </div>
      </section>

      <DiscoverRow v-if="knownFor.length > 0" heading="Known for" :items="knownFor" />

      <section v-if="others.length > 0" class="flex flex-col gap-2.5" aria-labelledby="credits">
        <h2 id="credits" class="text-base font-semibold">
          {{ person.provider === 'anilist' ? 'Anime' : 'Films and series' }}
        </h2>
        <ul class="flex flex-wrap gap-3 md:gap-4" aria-labelledby="credits">
          <DiscoverCard v-for="{ item } in others" :key="keyOf(item)" :result="item" />
        </ul>
      </section>
    </template>
  </div>
</template>
