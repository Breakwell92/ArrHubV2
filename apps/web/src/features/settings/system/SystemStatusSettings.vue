<script setup lang="ts">
import type { CheckResult, SystemStatus } from '@arrhub/contracts';
import { RotateCwIcon } from '@lucide/vue';
import { computed } from 'vue';
import { useServerEvent } from '@/api/live-events';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { formatBytes } from '@/features/library/format';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import LoadState from '../_shared/LoadState.vue';
import { useSystemStatusStore } from './system-store';

const store = useSystemStatusStore();
store.keepFresh();
useServerEvent('disk_space', ({ disks }) => {
  store.setDisks(disks);
});

type Tone = 'good' | 'bad' | 'off';
const toneDot: Record<Tone, string> = {
  good: 'bg-brand',
  bad: 'bg-destructive',
  off: 'bg-muted-foreground',
};

const fromCheck = (check: CheckResult | undefined, unset: string, good: string) =>
  check === undefined
    ? { tone: 'off' as const, text: unset }
    : {
        tone: check.ok ? ('good' as const) : ('bad' as const),
        text: check.message ?? (check.ok ? good : 'Failing'),
      };

const aiText: Record<SystemStatus['ai']['inUse'], string> = {
  local: 'The local model',
  frontier: 'The frontier fallback',
  none: 'None',
};

/** A tool's row, with how to fix it when it doesn't run. */
const toolCheck = (name: 'ffmpeg' | 'ffprobe', check: CheckResult) => ({
  name,
  ...fromCheck(check, '', 'Found'),
  ...(!check.ok && {
    hint: `Install ffmpeg so ${name} is on the PATH, or set ARRHUB_${name.toUpperCase()} to where ${name} is and restart ArrHub. Copies and file details need it.`,
  }),
});

const checks = computed<{ name: string; tone: Tone; text: string; hint?: string }[]>(() => {
  const status = store.data;
  if (!status) return [];
  return [
    { name: 'Download client', ...fromCheck(status.downloadClient, 'Not set up yet', 'Connected') },
    { name: 'VPN', ...fromCheck(status.vpn, 'Not required', 'Up') },
    { name: 'Tailscale', ...fromCheck(status.tailscale, 'No address saved', 'Answers') },
    {
      name: 'AI',
      tone:
        status.ai.inUse === 'local'
          ? ('good' as const)
          : status.ai.inUse === 'none'
            ? ('bad' as const)
            : ('off' as const),
      text: [aiText[status.ai.inUse], status.ai.message].filter(Boolean).join(': '),
    },
    toolCheck('ffmpeg', status.tools.ffmpeg),
    toolCheck('ffprobe', status.tools.ffprobe),
  ];
});

const usedShare = (free: number, total: number) => (total === 0 ? 0 : (total - free) / total);
</script>

<template>
  <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
    <div v-if="store.data" class="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle><h2>System status</h2></CardTitle>
          <CardDescription>
            ArrHub {{ store.data.version }}, started
            <time :datetime="store.data.startedAt" :title="formatDateTime(store.data.startedAt)">
              {{ formatAgo(store.data.startedAt) }}
            </time>
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <dl class="flex flex-col divide-y">
            <div
              v-for="check in checks"
              :key="check.name"
              class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5"
              :data-check="check.name"
            >
              <dt class="font-medium">{{ check.name }}</dt>
              <dd class="flex items-center gap-1.5 text-sm text-muted-foreground">
                <span
                  class="size-2 shrink-0 rounded-full"
                  :class="toneDot[check.tone]"
                  aria-hidden="true"
                />
                {{ check.text }}
              </dd>
              <dd v-if="check.hint" class="w-full text-sm text-muted-foreground">
                {{ check.hint }}
              </dd>
            </div>
          </dl>
          <Button
            variant="outline"
            class="h-11 w-fit md:h-9"
            :disabled="store.loading"
            @click="store.refresh"
          >
            <Spinner v-if="store.loading" data-icon="inline-start" />
            <RotateCwIcon v-else data-icon="inline-start" />
            Check again
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle><h2>Disks</h2></CardTitle>
          <CardDescription>Free space where media and downloads go.</CardDescription>
        </CardHeader>
        <CardContent>
          <p v-if="store.data.disks.length === 0" class="text-sm text-muted-foreground">
            No folders to measure yet.
          </p>
          <ul class="flex flex-col gap-4">
            <li
              v-for="disk in store.data.disks"
              :key="disk.path"
              class="flex flex-col gap-1.5"
              data-disk
            >
              <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                <span class="font-mono text-sm break-all">{{ disk.path }}</span>
                <span class="text-sm text-muted-foreground tabular-nums">
                  {{ formatBytes(disk.freeBytes) }} free of {{ formatBytes(disk.totalBytes) }}
                </span>
              </div>
              <div
                role="meter"
                :aria-label="`Space used on ${disk.path}`"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="Math.round(usedShare(disk.freeBytes, disk.totalBytes) * 100)"
                class="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
              >
                <div
                  class="h-full rounded-full"
                  :class="
                    usedShare(disk.freeBytes, disk.totalBytes) > 0.9 ? 'bg-warning' : 'bg-primary'
                  "
                  :style="{ width: `${String(usedShare(disk.freeBytes, disk.totalBytes) * 100)}%` }"
                />
              </div>
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  </LoadState>
</template>
