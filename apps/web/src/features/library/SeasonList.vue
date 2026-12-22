<script setup lang="ts">
import type {
  Episode,
  EpisodeId,
  LibraryTitleDetail,
  MediaFileId,
  Season,
  SeasonId,
} from '@arrhub/contracts';
import { ChevronDownIcon, DownloadIcon, PlayIcon, SearchIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import ToggleSwitch from './ToggleSwitch.vue';
import { episodeCode, formatDate, today } from './format';
import { screenLinks } from './links';
import ScreenLinkButton from './ScreenLinkButton.vue';
import { canDownload, isAdmin } from '@/stores/session';

/** Seasons, each opening to its episodes, with monitoring and links to search and play. */
const props = defineProps<{ title: LibraryTitleDetail; busy: boolean }>();
const emit = defineEmits<{
  monitorSeason: [seasonId: SeasonId, monitored: boolean];
  monitorEpisode: [episodeId: EpisodeId, monitored: boolean];
}>();

const fileOf = computed(() => {
  const files = new Map<EpisodeId, MediaFileId>();
  for (const file of props.title.files) {
    for (const episodeId of file.episodeIds) files.set(episodeId, file.id);
  }
  return files;
});

const aired = (episode: Episode) => episode.airDate !== undefined && episode.airDate <= today();

type EpisodeState = 'downloaded' | 'wanted' | 'missing' | 'upcoming';
const stateOf = (episode: Episode): EpisodeState => {
  if (fileOf.value.has(episode.id)) return 'downloaded';
  if (!aired(episode)) return 'upcoming';
  return props.title.monitored && episode.monitored ? 'wanted' : 'missing';
};
const stateDetails: Record<EpisodeState, { label: string; class: string }> = {
  downloaded: { label: 'Downloaded', class: 'text-brand' },
  wanted: { label: 'Wanted', class: 'text-warning' },
  missing: { label: 'Missing', class: 'text-muted-foreground' },
  upcoming: { label: 'Not out yet', class: 'text-muted-foreground' },
};

const seasons = computed(() => {
  const sorted = [...props.title.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  // Specials last, as people look for them least.
  const ordered = [
    ...sorted.filter((season) => season.seasonNumber > 0),
    ...sorted.filter((season) => season.seasonNumber === 0),
  ];
  return ordered.map((season) => {
    const episodes = props.title.episodes
      .filter((episode) => episode.seasonId === season.id)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    const out = episodes.filter(aired);
    const held = episodes.filter((episode) => fileOf.value.has(episode.id));
    return {
      season,
      episodes: episodes.map((episode) => ({
        episode,
        fileId: fileOf.value.get(episode.id),
        state: stateOf(episode),
      })),
      summary: `${String(held.length)} of ${String(out.length)} out`,
      held: held.length,
    };
  });
});

const seasonName = (season: Season) =>
  season.name ?? (season.seasonNumber === 0 ? 'Specials' : `Season ${String(season.seasonNumber)}`);

// The newest season is what people open most.
const openByDefault = computed(() =>
  seasons.value.findLast(({ season }) => season.seasonNumber > 0),
);
</script>

<template>
  <div class="flex flex-col gap-3">
    <Collapsible
      v-for="{ season, episodes, summary, held } in seasons"
      :key="season.id"
      v-slot="{ open }"
      :default-open="season.id === openByDefault?.season.id"
      class="overflow-hidden rounded-lg border bg-card"
    >
      <div class="flex items-center gap-2 pr-2">
        <CollapsibleTrigger
          class="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <ChevronDownIcon
            class="size-4 shrink-0 text-muted-foreground transition-transform"
            :class="open ? '' : '-rotate-90'"
            aria-hidden="true"
          />
          <span class="truncate font-medium">{{ seasonName(season) }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ summary }}</span>
        </CollapsibleTrigger>
        <ScreenLinkButton
          v-if="held > 0 && canDownload"
          :to="screenLinks.downloadSeason(season.id, `${title.title} ${seasonName(season)}`)"
          :label="`Download ${seasonName(season)}`"
          :icon="DownloadIcon"
          variant="ghost"
          icon-only
        />
        <ScreenLinkButton
          v-if="isAdmin"
          :to="screenLinks.search({ titleId: title.id, seasonId: season.id })"
          :label="`Search ${seasonName(season)}`"
          :icon="SearchIcon"
          variant="ghost"
          icon-only
        />
        <div v-if="isAdmin" class="flex size-11 items-center justify-center">
          <ToggleSwitch
            :model-value="season.monitored"
            :disabled="busy"
            :aria-label="`Monitor ${seasonName(season)}`"
            @update:model-value="emit('monitorSeason', season.id, $event)"
          />
        </div>
      </div>
      <CollapsibleContent>
        <ul class="flex flex-col divide-y border-t" :aria-label="`${seasonName(season)} episodes`">
          <li
            v-for="{ episode, fileId, state } in episodes"
            :key="episode.id"
            class="flex items-center gap-2 py-1.5 pr-2 pl-3"
          >
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="flex min-w-0 items-baseline gap-2">
                <span class="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                  {{ episodeCode(episode) }}
                </span>
                <span class="truncate">{{ episode.title ?? 'To be announced' }}</span>
              </span>
              <span class="flex flex-wrap gap-x-2 text-xs">
                <span :class="stateDetails[state].class">
                  {{ stateDetails[state].label }}
                </span>
                <span v-if="episode.airDate" class="text-muted-foreground">
                  {{ formatDate(episode.airDate) }}
                </span>
              </span>
            </div>
            <ScreenLinkButton
              v-if="fileId"
              :to="screenLinks.play(fileId)"
              :label="`Play ${episodeCode(episode)}`"
              :icon="PlayIcon"
              variant="ghost"
              icon-only
            />
            <ScreenLinkButton
              v-if="fileId && canDownload"
              :to="screenLinks.download(fileId)"
              :label="`Download ${episodeCode(episode)}`"
              :icon="DownloadIcon"
              variant="ghost"
              icon-only
            />
            <ScreenLinkButton
              v-if="isAdmin"
              :to="screenLinks.search({ titleId: title.id, episodeId: episode.id })"
              :label="`Search ${episodeCode(episode)}`"
              :icon="SearchIcon"
              variant="ghost"
              icon-only
            />
            <div v-if="isAdmin" class="flex size-11 shrink-0 items-center justify-center">
              <ToggleSwitch
                :model-value="episode.monitored"
                :disabled="busy"
                :aria-label="`Monitor ${episodeCode(episode)}`"
                @update:model-value="emit('monitorEpisode', episode.id, $event)"
              />
            </div>
          </li>
        </ul>
      </CollapsibleContent>
    </Collapsible>
  </div>
</template>
