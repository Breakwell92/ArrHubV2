<script setup lang="ts">
import type { Quality, QualitySizeLimit } from '@arrhub/contracts';
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
import { computed } from 'vue';
import {
  describeRange,
  episodeMinutes,
  filmMinutes,
  formatGigabytes,
  fromThumbs,
  sliderEnd,
  toGigabytes,
  toThumbs,
} from './size';

/**
 * One quality's size limits, on a slider in MB per minute with three thumbs: minimum, preferred
 * and maximum. Beside it, what that means in GB for a 2-hour film and a 45-minute episode.
 */
const limit = defineModel<QualitySizeLimit>({ required: true });
const props = defineProps<{ quality: Quality | undefined }>();

// Fixed while the row is shown, so the scale doesn't move under a finger.
const end = sliderEnd(props.quality, limit.value);
const thumbs = computed({
  get: () => toThumbs(limit.value, end),
  set: (values: number[]) => {
    limit.value = fromThumbs(limit.value.quality, values, end);
  },
});

const thumbNames = ['Minimum', 'Preferred', 'Maximum'];
const mb = (value: number | undefined, none: string) =>
  value === undefined ? none : `${String(value)} MB/min`;
const valueText = (index: number, value: number) => {
  if (index > 0 && value >= end) return index === 1 ? 'No preference' : 'No limit';
  return `${String(value)} MB per minute, ${formatGigabytes(toGigabytes(value, filmMinutes))} for a 2-hour film`;
};
const preferredFilm = computed(() =>
  limit.value.preferredMbPerMinute === undefined
    ? undefined
    : formatGigabytes(toGigabytes(limit.value.preferredMbPerMinute, filmMinutes)),
);
</script>

<template>
  <div class="flex flex-col gap-2 py-3" :data-size-limit="limit.quality">
    <div class="flex flex-wrap items-baseline justify-between gap-x-3">
      <h4 class="text-sm font-semibold">{{ limit.quality }}</h4>
      <p class="text-xs text-muted-foreground tabular-nums" data-testid="mb-per-minute">
        {{ mb(limit.minMbPerMinute, '0') }} to {{ mb(limit.maxMbPerMinute, 'no limit') }}
        <template v-if="limit.preferredMbPerMinute !== undefined">
          · aim {{ limit.preferredMbPerMinute }}
        </template>
      </p>
    </div>
    <SliderRoot
      v-model="thumbs"
      :min="0"
      :max="end"
      :step="1"
      class="relative flex h-11 w-full touch-none items-center select-none md:h-7 md:pointer-coarse:h-11"
    >
      <SliderTrack class="relative h-1.5 grow overflow-hidden rounded-full bg-muted">
        <SliderRange class="absolute h-full bg-primary" />
      </SliderTrack>
      <SliderThumb
        v-for="(name, index) in thumbNames"
        :key="name"
        :aria-label="`${name} for ${limit.quality}`"
        :aria-valuetext="valueText(index, thumbs[index] ?? 0)"
        class="block size-5 rounded-full border-2 bg-background shadow-sm outline-none transition-[box-shadow] hover:ring-4 hover:ring-ring/40 focus-visible:ring-4 focus-visible:ring-ring/50 pointer-coarse:size-6"
        :class="index === 1 ? 'border-brand bg-primary' : 'border-primary'"
      />
    </SliderRoot>
    <dl class="grid grid-cols-2 gap-x-3 text-xs" data-testid="gb-preview">
      <div>
        <dt class="text-faint-foreground">2-hour film</dt>
        <dd class="font-medium tabular-nums">
          {{ describeRange(limit, filmMinutes)
          }}<span v-if="preferredFilm" class="text-muted-foreground"
            >, aim {{ preferredFilm }}</span
          >
        </dd>
      </div>
      <div>
        <dt class="text-faint-foreground">45-minute episode</dt>
        <dd class="font-medium tabular-nums">{{ describeRange(limit, episodeMinutes) }}</dd>
      </div>
    </dl>
  </div>
</template>
