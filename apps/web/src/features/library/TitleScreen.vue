<script setup lang="ts">
import type {
  LanguagePreference,
  LibraryTitleDetail,
  QualityProfileId,
  TitleId,
} from '@arrhub/contracts';
import { librarySectionOf } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  FolderIcon,
  ReplaceIcon,
  RotateCwIcon,
  SearchXIcon,
  SparklesIcon,
  StarIcon,
} from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, onScopeDispose, shallowRef, watch, watchEffect } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import ToggleSwitch from './ToggleSwitch.vue';
import CharacterCard from '@/features/discover/CharacterCard.vue';
import DiscoverRow from '@/features/discover/DiscoverRow.vue';
import { personPath } from '@/features/discover/links';
import PersonCard from '@/features/discover/PersonCard.vue';
import ScrollRow from '@/features/discover/ScrollRow.vue';
import TitleLanguagePreference from '@/features/language-preferences/TitleLanguagePreference.vue';
import { useResource } from '@/stores/_base/resource';
import { profilesFor } from '@/stores/quality-profiles';
import { isAdmin } from '@/stores/session';
import FileList from './FileList.vue';
import { formatBytes, formatDate, mediaTypeLabels } from './format';
import { screenLinks } from './links';
import { openTitleSection } from './open-title';
import { useLibraryOptionsStore } from './options-store';
import PosterImage from './PosterImage.vue';
import RemoveTitleDialog from './RemoveTitleDialog.vue';
import ScreenLinkButton from './ScreenLinkButton.vue';
import SeasonList from './SeasonList.vue';
import { sectionAt, sectionById } from './sections';
import StatusBadge from './StatusBadge.vue';
import TitleActions from './TitleActions.vue';
import TitleMoreMenu from './TitleMoreMenu.vue';
import { useTitleAbout } from './use-title-about';

const props = defineProps<{ titleId: string }>();
const id = computed(() => props.titleId as TitleId);

const title = useResource((signal) => api.library.get({ params: { titleId: id.value }, signal }));
title.keepFresh();
watch(id, () => void title.refresh());
useServerEvent('import_done', ({ result }) => {
  if (result.titleId === id.value) void title.refresh();
});

const options = useLibraryOptionsStore();
options.keepFresh();

const notFound = computed(
  () => title.error.value instanceof ApiError && title.error.value.status === 404,
);
const detail = computed(() => title.data.value);
// Nothing is left to search for. A wrong file is replaced from the end of the page.
const complete = computed(() => detail.value?.status === 'downloaded');
const about = useTitleAbout(detail);
const episodic = computed(() => detail.value !== undefined && detail.value.mediaType !== 'film');
const wide = useMediaQuery('(min-width: 768px)');

watch(
  () => detail.value?.title,
  (name) => {
    if (name) document.title = `${name} · ArrHub`;
  },
);

// One change at a time. Every route answers with the whole title, so the answer replaces it.
const saving = shallowRef(false);
const saveError = shallowRef<string>();
const save = async (change: () => Promise<LibraryTitleDetail>) => {
  saving.value = true;
  saveError.value = undefined;
  try {
    title.set(await change());
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : 'Something went wrong';
  } finally {
    saving.value = false;
  }
};

const update = (body: {
  monitored?: boolean;
  waitForMatch?: boolean;
  qualityProfileId?: QualityProfileId;
}) => save(() => api.library.update({ params: { titleId: id.value }, body }));

// The preference route answers with nothing, so the title is changed here to match.
const keepLanguagePreference = (preference: LanguagePreference | null) => {
  const current = detail.value;
  if (!current) return;
  const next = { ...current };
  if (preference) next.languagePreference = preference;
  else delete next.languagePreference;
  title.set(next);
};

const searching = shallowRef<'idle' | 'busy' | 'started'>('idle');
const searchAutomatically = async () => {
  searching.value = 'busy';
  saveError.value = undefined;
  try {
    await api.search.automatic({ body: { titleId: id.value } });
    searching.value = 'started';
  } catch (error) {
    searching.value = 'idle';
    saveError.value = error instanceof Error ? error.message : 'The search did not start';
  }
};

const filesSummary = computed(() => {
  const files = detail.value?.files ?? [];
  const bytes = files.reduce((total, file) => total + file.sizeBytes, 0);
  return `${String(files.length)} ${files.length === 1 ? 'file' : 'files'}, ${formatBytes(bytes)}`;
});

// Its type's profiles, and the one it has now even if that is for another type.
const profiles = computed(() => {
  const all = options.data?.profiles ?? [];
  const value = detail.value;
  if (!value) return [];
  const own = profilesFor(all, value.mediaType);
  const current = all.find(({ id }) => id === value.qualityProfileId);
  return current && !own.includes(current) ? [...own, current] : own;
});
const profileName = computed(
  () => profiles.value.find(({ id }) => id === detail.value?.qualityProfileId)?.name,
);
const facts = computed(() => {
  const value = detail.value;
  if (!value) return [];
  return [
    value.year === undefined ? undefined : String(value.year),
    mediaTypeLabels[value.mediaType],
    value.runtimeMinutes === undefined ? undefined : `${String(value.runtimeMinutes)} min`,
    value.mediaType === 'film' || value.seasons.length === 0
      ? undefined
      : `${String(value.seasons.filter((season) => season.seasonNumber > 0).length)} seasons`,
  ].filter((fact) => fact !== undefined);
});

const router = useRouter();
// Albums and games have screens of their own. Links that only know the id lead here first.
const ownScreens: Partial<Record<string, string>> = { music: '/music/albums', game: '/games' };
watch(detail, (value) => {
  const screen = value && ownScreens[value.mediaType];
  if (screen && value.id === id.value) void router.replace(`${screen}/${value.id}`);
});
const cameFrom = () => sectionAt((window.history.state as { back?: unknown } | null)?.back);
// The title's part of the library. Until it loads, the one this came from.
const section = computed(() => {
  const id = detail.value && librarySectionOf(detail.value);
  return id ? sectionById(id) : cameFrom();
});
watchEffect(() => {
  openTitleSection.value = section.value?.id;
});
onScopeDispose(() => {
  openTitleSection.value = undefined;
});

// Back to its section as it was left, text included, when that is where this came from. After a
// removal the title's page is replaced, as it would only say the title is gone.
const goBack = (afterRemoval = false) => {
  const path = section.value?.path ?? '/library';
  if (section.value && cameFrom() === section.value) router.back();
  else if (afterRemoval) void router.replace(path);
  else void router.push(path);
};

const removing = shallowRef(false);
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-5 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-6 md:px-8 md:pt-5 md:pb-8"
  >
    <div class="flex items-center justify-between gap-2">
      <Button variant="ghost" class="-ml-2.5 text-muted-foreground" @click="goBack()">
        <ChevronLeftIcon data-icon="inline-start" />
        {{ section?.label ?? 'Library' }}
      </Button>
      <TitleMoreMenu v-if="detail && !notFound" @remove="removing = true" />
    </div>

    <div v-if="title.state.value === 'loading'" class="flex gap-4" aria-busy="true">
      <Skeleton class="aspect-2/3 w-28 shrink-0 rounded-md md:w-48" />
      <div class="flex flex-1 flex-col gap-3">
        <Skeleton class="h-7 w-2/3" />
        <Skeleton class="h-4 w-1/3" />
        <Skeleton class="h-16 w-full" />
      </div>
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">Not in the library</h1>
        <EmptyDescription>It may have been removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/library">Go to the library</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="title.state.value === 'error' || !detail">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h1 class="text-lg font-medium">This title didn't load</h1>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="title.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section class="flex gap-4 md:gap-7" aria-labelledby="title-name">
        <PosterImage
          :src="detail.posterUrl"
          :alt="`${detail.title} poster`"
          eager
          class="w-28 shrink-0 self-start sm:w-36 md:w-48"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <h1 id="title-name" class="text-[22px] leading-tight font-bold md:text-3xl">
              {{ detail.title }}
            </h1>
            <p class="text-sm text-muted-foreground">
              {{ facts.join(' · ') }}
              <span
                v-if="about?.rating"
                class="ml-1 inline-flex items-center gap-0.5 whitespace-nowrap"
                :aria-label="`Rated ${about.rating.toFixed(1)} out of 10`"
              >
                <StarIcon class="size-3.5 fill-current text-warning" aria-hidden="true" />
                {{ about.rating.toFixed(1) }}
              </span>
            </p>
            <div class="flex flex-wrap gap-1.5">
              <StatusBadge :status="detail.status" />
              <Badge v-if="!detail.monitored" variant="outline">Not monitored</Badge>
            </div>
            <ul v-if="about?.genres.length" class="flex flex-wrap gap-1.5" aria-label="Genres">
              <li v-for="genre in about.genres" :key="genre">
                <Badge variant="secondary">{{ genre }}</Badge>
              </li>
            </ul>
          </div>
          <p
            v-if="wide && detail.overview"
            class="max-w-prose leading-relaxed text-muted-foreground"
          >
            {{ detail.overview }}
          </p>
          <TitleActions
            v-if="wide"
            :title="detail"
            :searching
            :hide-search="complete"
            @search-automatically="searchAutomatically"
          />
        </div>
      </section>

      <!-- On a phone the poster leaves no room beside it, so these go below. -->
      <div v-if="!wide" class="flex flex-col gap-4">
        <TitleActions
          :title="detail"
          :searching
          :hide-search="complete"
          stacked
          @search-automatically="searchAutomatically"
        />
        <p v-if="detail.overview" class="leading-relaxed text-muted-foreground">
          {{ detail.overview }}
        </p>
      </div>

      <Alert v-if="saveError" variant="destructive" role="alert">
        <AlertTitle>Couldn't save that</AlertTitle>
        <AlertDescription>{{ saveError }}</AlertDescription>
      </Alert>
      <Alert v-if="searching === 'started'" role="status">
        <SparklesIcon />
        <AlertTitle>Searching in the background</AlertTitle>
        <AlertDescription>ArrHub picks a release and grabs it when one fits.</AlertDescription>
      </Alert>

      <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div class="flex min-w-0 flex-col gap-5">
          <section v-if="episodic" class="flex flex-col gap-3" aria-labelledby="seasons-heading">
            <h2 id="seasons-heading" class="text-lg font-bold">Seasons</h2>
            <p v-if="detail.seasons.length === 0" class="text-muted-foreground">
              No seasons are known yet.
            </p>
            <SeasonList
              v-else
              :title="detail"
              :busy="saving"
              @monitor-season="
                (seasonId, monitored) =>
                  save(() =>
                    api.library.setSeasonMonitored({
                      params: { titleId: id, seasonId },
                      body: { monitored },
                    }),
                  )
              "
              @monitor-episode="
                (episodeId, monitored) =>
                  save(() =>
                    api.library.setEpisodeMonitored({
                      params: { titleId: id, episodeId },
                      body: { monitored },
                    }),
                  )
              "
            />
          </section>

          <Card size="sm">
            <Collapsible v-slot="{ open }" :default-open="!episodic">
              <CardHeader>
                <CardTitle as="h2">
                  <CollapsibleTrigger
                    v-if="detail.files.length > 0"
                    class="-my-2 flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <ChevronDownIcon
                      class="size-4 shrink-0 text-muted-foreground transition-transform"
                      :class="open ? '' : '-rotate-90'"
                      aria-hidden="true"
                    />
                    Files
                    <span class="text-xs font-normal text-muted-foreground">{{
                      filesSummary
                    }}</span>
                  </CollapsibleTrigger>
                  <template v-else>Files</template>
                </CardTitle>
                <CardDescription v-if="detail.files.length === 0">
                  Nothing is downloaded yet.
                </CardDescription>
              </CardHeader>
              <CollapsibleContent>
                <CardContent v-if="detail.files.length > 0" class="pt-4">
                  <FileList
                    :title-id="id"
                    :files="detail.files"
                    :episodes="detail.episodes"
                    :hide-actions="!episodic && detail.files.length === 1"
                  />
                </CardContent>
              </CollapsibleContent>
            </Collapsible>
          </Card>
        </div>

        <Card size="sm">
          <Collapsible v-slot="{ open }">
            <CardHeader>
              <CardTitle as="h2">
                <CollapsibleTrigger
                  class="-my-2 flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  data-testid="title-settings"
                >
                  <ChevronDownIcon
                    class="size-4 shrink-0 text-muted-foreground transition-transform"
                    :class="open ? '' : '-rotate-90'"
                    aria-hidden="true"
                  />
                  Settings
                  <span
                    v-if="profileName"
                    class="min-w-0 truncate text-xs font-normal text-muted-foreground"
                    >{{ profileName }}</span
                  >
                </CollapsibleTrigger>
              </CardTitle>
            </CardHeader>
            <CollapsibleContent>
              <CardContent class="flex flex-col gap-4 pt-4">
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel for="title-monitored">Monitored</FieldLabel>
                    <FieldDescription>Look for what is missing, and for upgrades.</FieldDescription>
                  </FieldContent>
                  <ToggleSwitch
                    id="title-monitored"
                    :model-value="detail.monitored"
                    :disabled="saving"
                    @update:model-value="update({ monitored: $event })"
                  />
                </Field>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel for="title-wait">Wait for a match</FieldLabel>
                    <FieldDescription>
                      Keep searching until a release meets the rules, without asking.
                    </FieldDescription>
                  </FieldContent>
                  <ToggleSwitch
                    id="title-wait"
                    :model-value="detail.waitForMatch"
                    :disabled="saving"
                    @update:model-value="update({ waitForMatch: $event })"
                  />
                </Field>
                <Separator />
                <Field>
                  <FieldLabel for="title-quality">Quality profile</FieldLabel>
                  <NativeSelect
                    id="title-quality"
                    class="w-full [&_select]:h-11 md:[&_select]:h-9"
                    :model-value="detail.qualityProfileId ?? ''"
                    :disabled="saving || profiles.length === 0"
                    @update:model-value="update({ qualityProfileId: $event as QualityProfileId })"
                  >
                    <NativeSelectOption v-if="!detail.qualityProfileId" value="" disabled>
                      Default for {{ mediaTypeLabels[detail.mediaType].toLowerCase() }}
                    </NativeSelectOption>
                    <NativeSelectOption
                      v-for="profile in profiles"
                      :key="profile.id"
                      :value="profile.id"
                    >
                      {{ profile.name }}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <div
                  v-if="detail.folder ?? detail.rootFolder"
                  class="flex min-h-11 items-center gap-3"
                  data-testid="title-folder"
                >
                  <FolderIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <span class="font-medium">Folder</span>
                    <span class="text-xs break-all text-muted-foreground">{{
                      detail.folder ?? detail.rootFolder
                    }}</span>
                    <span v-if="detail.folder" class="text-xs text-faint-foreground">
                      Its own folder: new downloads go here
                    </span>
                  </div>
                </div>
                <Separator />
                <TitleLanguagePreference :title="detail" @saved="keepLanguagePreference" />
                <p class="text-xs text-faint-foreground">
                  Added {{ formatDate(detail.createdAt) }}
                </p>
              </CardContent>
            </CollapsibleContent>
          </Collapsible>
        </Card>
      </div>

      <ScrollRow v-if="about?.cast.length" heading="Cast">
        <PersonCard
          v-for="member in about.cast"
          :key="member.personId"
          :to="personPath(about.provider, member.personId)"
          :name="member.name"
          :photo-url="member.photoUrl"
          :detail="member.character"
        />
      </ScrollRow>
      <ScrollRow v-if="about?.characters.length" heading="Characters">
        <CharacterCard
          v-for="(character, index) in about.characters"
          :key="`${index}:${character.name}`"
          :character
        />
      </ScrollRow>
      <DiscoverRow
        v-if="about?.recommendations.length"
        heading="More like this"
        :items="about.recommendations"
      />

      <!-- An episode is replaced with its own search button, in the list of seasons. -->
      <section
        v-if="isAdmin && complete && !episodic"
        class="flex flex-col gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between"
        aria-labelledby="replace-heading"
      >
        <div class="flex flex-col gap-0.5">
          <h2 id="replace-heading" class="font-medium">Wrong file?</h2>
          <p class="text-sm text-muted-foreground">
            Pick another release. It replaces this file once it has downloaded.
          </p>
        </div>
        <ScreenLinkButton
          :to="screenLinks.search({ titleId: detail.id })"
          label="Find a replacement"
          :icon="ReplaceIcon"
          variant="outline"
        />
      </section>
      <RemoveTitleDialog v-model:open="removing" :title="detail" @removed="goBack(true)" />
    </template>
  </div>
</template>
