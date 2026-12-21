<script setup lang="ts">
import type { DiscoverProvider } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { ChevronLeftIcon, RotateCwIcon, SearchXIcon, StarIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { api } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { mediaTypeLabels } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import { useResource } from '@/stores/_base/resource';
import CharacterCard from './CharacterCard.vue';
import DiscoverRow from './DiscoverRow.vue';
import { useGoBack } from './go-back';
import { personPath } from './links';
import PersonCard from './PersonCard.vue';
import ScrollRow from './ScrollRow.vue';
import TitleAddActions from './TitleAddActions.vue';
import TmdbNotice from './TmdbNotice.vue';

/**
 * A title from Discover: its poster, backdrop, facts and overview, a way to add it, its cast or
 * characters, and titles like it. Each person and title opens its own view, so the back button
 * walks back through them. Display only: what TMDB says here is never sent to a model.
 */
const props = defineProps<{ provider: string; mediaType: string; id: string }>();

const params = computed(() => ({
  provider: props.provider as DiscoverProvider,
  mediaType: props.mediaType as 'film' | 'series' | 'anime',
  id: props.id,
}));
const view = useResource((signal) => api.metadata.details({ params: params.value, signal }));
view.keepFresh();
watch(params, () => void view.refresh());

const details = computed(() => view.data.value);
const problem = computed(() =>
  view.error.value instanceof ApiError ? view.error.value.status : undefined,
);
const noKey = computed(() => problem.value === 503 && params.value.provider === 'tmdb');

watch(
  () => details.value?.item.title,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
  { immediate: true },
);

const plural = (count: number, one: string) => `${String(count)} ${one}${count === 1 ? '' : 's'}`;
const facts = computed(() => {
  const value = details.value;
  if (!value) return [];
  return [
    value.item.year === undefined ? undefined : String(value.item.year),
    mediaTypeLabels[value.item.mediaType],
    value.seasonCount
      ? plural(value.seasonCount, 'season')
      : value.item.mediaType === 'anime' && value.episodeCount
        ? plural(value.episodeCount, 'episode')
        : value.runtimeMinutes
          ? `${String(value.runtimeMinutes)} min`
          : undefined,
  ].filter((fact) => fact !== undefined);
});

const wide = useMediaQuery('(min-width: 768px)');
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
      <Skeleton class="aspect-2/3 w-28 shrink-0 rounded-md md:w-48" />
      <div class="flex flex-1 flex-col gap-3">
        <Skeleton class="h-7 w-2/3" />
        <Skeleton class="h-4 w-1/3" />
        <Skeleton class="h-16 w-full" />
      </div>
    </div>

    <TmdbNotice
      v-else-if="noKey"
      :unavailable="[{ mediaType: params.mediaType, reason: 'tmdb_key_missing' }]"
    />

    <Empty v-else-if="problem === 404">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">No such title</h1>
        <EmptyDescription>The provider doesn't know this title.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/discover">Go to Discover</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="view.state.value === 'error' || !details">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This title didn't load</h1>
        <EmptyDescription>The metadata provider may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="view.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section class="flex flex-col gap-4" aria-labelledby="discover-title-name">
        <div
          v-if="details.backdropUrl"
          class="-mx-4 -mt-2 aspect-[21/9] overflow-hidden bg-secondary md:mx-0 md:mt-0 md:max-h-80 md:w-full md:rounded-lg"
          data-backdrop
        >
          <img
            :src="api.url(details.backdropUrl)"
            alt=""
            class="size-full object-cover"
            decoding="async"
          />
        </div>
        <div class="flex gap-4 md:gap-7">
          <PosterImage
            :src="details.item.posterUrl"
            :alt="`${details.item.title} poster`"
            eager
            class="w-28 shrink-0 self-start sm:w-36 md:w-48"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-3">
            <div class="flex flex-col gap-1.5">
              <h1 id="discover-title-name" class="text-[22px] leading-tight font-bold md:text-3xl">
                {{ details.item.title }}
              </h1>
              <p class="text-sm text-muted-foreground">
                {{ facts.join(' · ') }}
                <span
                  v-if="details.rating !== undefined"
                  class="ml-1 inline-flex items-center gap-0.5 whitespace-nowrap"
                  :aria-label="`Rated ${details.rating} out of 10`"
                >
                  <StarIcon class="size-3.5 fill-current text-warning" aria-hidden="true" />
                  {{ details.rating.toFixed(1) }}
                </span>
              </p>
              <ul
                v-if="details.genres.length > 0"
                class="flex flex-wrap gap-1.5"
                aria-label="Genres"
              >
                <li v-for="genre in details.genres" :key="genre">
                  <Badge variant="secondary">{{ genre }}</Badge>
                </li>
              </ul>
            </div>
            <TitleAddActions v-if="wide" :result="details.item" />
            <p
              v-if="wide && details.item.overview"
              class="max-w-prose leading-relaxed text-muted-foreground"
            >
              {{ details.item.overview }}
            </p>
          </div>
        </div>
        <!-- On a phone the poster leaves no room beside it, so these go below. -->
        <div v-if="!wide" class="flex flex-col gap-4">
          <TitleAddActions :result="details.item" />
          <p v-if="details.item.overview" class="leading-relaxed text-muted-foreground">
            {{ details.item.overview }}
          </p>
        </div>
      </section>

      <ScrollRow v-if="details.cast.length > 0" heading="Cast">
        <PersonCard
          v-for="member in details.cast"
          :key="member.personId"
          :to="personPath(details.provider, member.personId)"
          :name="member.name"
          :photo-url="member.photoUrl"
          :detail="member.character"
        />
      </ScrollRow>

      <ScrollRow v-if="details.characters.length > 0" heading="Characters">
        <CharacterCard
          v-for="(character, index) in details.characters"
          :key="`${index}:${character.name}`"
          :character
        />
      </ScrollRow>

      <DiscoverRow
        v-if="details.recommendations.length > 0"
        heading="More like this"
        :items="details.recommendations"
      />
    </template>
  </div>
</template>
