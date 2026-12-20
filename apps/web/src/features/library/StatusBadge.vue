<script setup lang="ts">
import type { TitleStatus } from '@arrhub/contracts';
import { CircleCheckIcon, CircleDashedIcon, SearchIcon } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';
import { statusDetails } from './format';

defineProps<{ status: TitleStatus }>();

const icons = { downloaded: CircleCheckIcon, wanted: SearchIcon, missing: CircleDashedIcon };
const classes: Record<TitleStatus, string> = {
  downloaded: 'bg-primary/14 text-brand',
  wanted: 'bg-warning/14 text-warning',
  missing: 'bg-secondary text-muted-foreground',
};
</script>

<template>
  <Badge :class="classes[status]" :title="statusDetails[status].description">
    <component :is="icons[status]" data-icon="inline-start" aria-hidden="true" />
    {{ statusDetails[status].label }}
  </Badge>
</template>
