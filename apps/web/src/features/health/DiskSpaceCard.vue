<script setup lang="ts">
import { TriangleAlertIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatBytes } from '@/features/library/format';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { diskRole, thresholdGb, usedShare } from './format';
import { useHealthSummaryStore } from './health-store';
import ThresholdForm from './ThresholdForm.vue';

/** Free space on each folder's disk, against the warning threshold, which can change here. */
const summary = useHealthSummaryStore();
summary.keepFresh();

const disks = computed(() =>
  (summary.data?.disks ?? []).map((disk) => {
    const used = usedShare(disk);
    return {
      ...disk,
      role: diskRole(disk),
      usedPercent: Math.round(used * 100),
      fill: disk.low ? 'bg-warning' : 'bg-primary',
    };
  }),
);
const threshold = computed(() => thresholdGb(summary.data?.diskWarningBytes ?? 0));
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Disk space</h2></CardTitle>
      <CardDescription>Free space where media, downloads and ArrHub's data go.</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-5">
      <LoadState :state="summary.state" :error="summary.error" @retry="summary.refresh">
        <p v-if="disks.length === 0" class="text-sm text-muted-foreground">
          No folders to measure yet.
        </p>
        <ul v-else class="flex flex-col gap-4">
          <li
            v-for="disk in disks"
            :key="`${disk.role}:${disk.path}`"
            class="flex flex-col gap-1.5"
            :data-disk="disk.path"
          >
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <span class="flex min-w-0 items-baseline gap-2">
                <span class="text-sm font-medium">{{ disk.role }}</span>
                <span class="font-mono text-sm break-all text-muted-foreground">{{
                  disk.path
                }}</span>
              </span>
              <span class="text-sm text-muted-foreground tabular-nums">
                {{ formatBytes(disk.freeBytes) }} free of {{ formatBytes(disk.totalBytes) }}
              </span>
            </div>
            <div
              role="meter"
              :aria-label="`Space used on ${disk.path}`"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="disk.usedPercent"
              class="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
            >
              <div
                class="h-full rounded-full"
                :class="disk.fill"
                :style="{ width: `${String(disk.usedPercent)}%` }"
              />
            </div>
            <p v-if="disk.low" class="flex items-center gap-1.5 text-sm text-warning">
              <TriangleAlertIcon class="size-4 shrink-0" aria-hidden="true" />
              Less than {{ threshold }} GB free
            </p>
          </li>
        </ul>
      </LoadState>
      <ThresholdForm v-if="summary.data" :threshold-gb="threshold" @saved="summary.refresh" />
    </CardContent>
  </Card>
</template>
