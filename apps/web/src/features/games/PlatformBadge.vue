<script setup lang="ts">
import type { WantedGamePlatform } from '@arrhub/contracts';
import { cn } from 'cn';
import type { HTMLAttributes } from 'vue';
import { platformNames, platformStatusLabels } from './platforms';

/**
 * A platform's short name. Filled once it is downloaded, outlined while wanted, and faint while not
 * monitored. `full` gives its whole name.
 */
const props = defineProps<{
  platform: WantedGamePlatform;
  full?: boolean;
  class?: HTMLAttributes['class'];
}>();

const classes = {
  downloaded: 'bg-primary text-primary-foreground border-transparent',
  wanted: 'bg-background/90 text-foreground border-warning/70',
  missing: 'bg-background/80 text-muted-foreground border-border',
};
</script>

<template>
  <span
    :class="
      cn(
        'inline-flex h-5 items-center rounded-sm border px-1.5 text-[11px] leading-none font-bold whitespace-nowrap',
        classes[props.platform.status],
        props.class,
      )
    "
    :title="`${platformNames[platform.platform].name}: ${platformStatusLabels[platform.status]}`"
  >
    {{ full ? platformNames[platform.platform].name : platformNames[platform.platform].short
    }}<span class="sr-only">, {{ platformStatusLabels[platform.status] }}</span>
  </span>
</template>
