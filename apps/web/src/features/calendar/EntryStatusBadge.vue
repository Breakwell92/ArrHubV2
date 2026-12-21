<script setup lang="ts">
import { Badge } from '@/components/ui/badge';
import { type EntryStatus, statusDetails } from './entries';

/** Downloaded, missing or upcoming. `compact` leaves only the icon, for a month's small cells. */
defineProps<{ status: EntryStatus; compact?: boolean }>();
</script>

<template>
  <Badge
    v-if="!compact"
    :class="statusDetails[status].badge"
    :title="statusDetails[status].description"
    data-testid="status"
  >
    <component :is="statusDetails[status].icon" data-icon="inline-start" aria-hidden="true" />
    {{ statusDetails[status].label }}
  </Badge>
  <component
    :is="statusDetails[status].icon"
    v-else
    class="size-3.5 shrink-0"
    :class="statusDetails[status].text"
    aria-hidden="true"
    data-testid="status"
  />
</template>
