<script setup lang="ts">
import type { GamePlatform } from '@arrhub/contracts';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { platformFamilies, platformNames } from './platforms';

/** Chips for every platform, grouped by maker, to choose several. */
const chosen = defineModel<GamePlatform[]>({ required: true });
defineProps<{ labelledby: string; disabled?: boolean }>();

const pick = (value: unknown) => {
  if (!Array.isArray(value)) return;
  chosen.value = platformFamilies.flatMap(({ platforms }) =>
    platforms.filter((platform) => value.includes(platform)),
  );
};

const chipClass =
  'h-11 rounded-full px-3.5 text-muted-foreground md:h-9 data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ToggleGroup
    type="multiple"
    variant="outline"
    :spacing="2"
    class="flex flex-col items-stretch gap-3"
    :aria-labelledby="labelledby"
    :disabled
    :model-value="chosen"
    @update:model-value="pick"
  >
    <div v-for="family in platformFamilies" :key="family.family" class="flex flex-col gap-1.5">
      <span class="text-xs font-bold tracking-wider text-faint-foreground uppercase">
        {{ family.name }}
      </span>
      <div class="flex flex-wrap gap-2">
        <ToggleGroupItem
          v-for="platform in family.platforms"
          :key="platform"
          :value="platform"
          :class="chipClass"
        >
          {{ platformNames[platform].name }}
        </ToggleGroupItem>
      </div>
    </div>
  </ToggleGroup>
</template>
