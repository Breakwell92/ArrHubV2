<script setup lang="ts">
import { CheckIcon, DownloadIcon, SparklesIcon } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import CopyMagnetButton from '@/features/library/CopyMagnetButton.vue';
import { isAdmin } from '@/stores/session';
import LanguageVerdict from './LanguageVerdict.vue';
import ReleaseSize from './ReleaseSize.vue';
import { formatAge, magnetOf, type ReleaseRow } from './releases';

/** Releases as cards, for a phone. */
defineProps<{ rows: ReleaseRow[]; grabbed: ReadonlySet<string> }>();
const emit = defineEmits<{ grab: [row: ReleaseRow] }>();
</script>

<template>
  <ul class="flex flex-col gap-3">
    <li
      v-for="row in rows"
      :key="row.id"
      class="flex flex-col gap-3 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10"
      :class="row.isTop && 'ring-brand/50'"
      :data-release="row.id"
    >
      <div class="flex items-start gap-3">
        <span
          v-if="row.score !== undefined"
          class="flex size-10 shrink-0 flex-col items-center justify-center rounded-lg bg-secondary leading-none"
          :aria-label="`Score ${String(row.score)}`"
        >
          <span class="text-base font-bold">{{ row.score }}</span>
          <span class="text-[10px] text-faint-foreground">score</span>
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <p class="font-medium break-words">{{ row.name }}</p>
          <p v-if="row.encoding" class="flex flex-wrap items-center gap-2" data-encoding>
            <span class="text-base font-bold">{{ row.encoding }}</span>
            <Badge v-if="row.lossless" class="bg-primary/14 text-brand">Lossless</Badge>
          </p>
          <div class="flex flex-wrap gap-1.5">
            <Badge v-if="row.isTop" class="bg-primary/14 text-brand">
              <SparklesIcon data-icon="inline-start" />V2's pick
            </Badge>
            <Badge v-if="row.quality" variant="secondary">{{ row.quality }}</Badge>
            <Badge v-if="row.score !== undefined && !row.meetsRequirements" variant="outline">
              Misses a requirement
            </Badge>
          </div>
        </div>
      </div>

      <p v-if="row.pickReason" class="text-brand">{{ row.pickReason }}</p>
      <p v-else-if="row.reasons.length > 0" class="text-muted-foreground">
        {{ row.reasons.join('. ') }}
      </p>
      <p v-if="row.rejection" class="text-warning">{{ row.rejection.reason }}</p>

      <dl class="grid grid-cols-3 gap-x-3 gap-y-2">
        <div class="col-span-2 flex flex-col">
          <dt class="text-xs text-faint-foreground">Size</dt>
          <dd><ReleaseSize :row /></dd>
        </div>
        <div class="flex flex-col">
          <dt class="text-xs text-faint-foreground">Seeders</dt>
          <dd>{{ row.seeders ?? '—' }}</dd>
        </div>
        <div class="flex min-w-0 flex-col">
          <dt class="text-xs text-faint-foreground">Indexer</dt>
          <dd class="truncate">{{ row.indexerName }}</dd>
        </div>
        <div class="flex min-w-0 flex-col">
          <dt class="text-xs text-faint-foreground">Group</dt>
          <dd class="truncate">{{ row.group ?? '—' }}</dd>
        </div>
        <div class="flex flex-col">
          <dt class="text-xs text-faint-foreground">Age</dt>
          <dd>{{ formatAge(row.publishDate) }}</dd>
        </div>
        <div class="col-span-3 flex items-center gap-2">
          <dt class="text-xs text-faint-foreground">Language</dt>
          <dd><LanguageVerdict :row /></dd>
        </div>
      </dl>

      <div class="flex items-start gap-2">
        <Button
          class="h-11 flex-1 md:h-8"
          :variant="row.isTop ? 'default' : 'outline'"
          :disabled="grabbed.has(row.id)"
          :aria-label="`Grab ${row.name}`"
          @click="emit('grab', row)"
        >
          <template v-if="grabbed.has(row.id)"
            ><CheckIcon data-icon="inline-start" />Grabbed</template
          >
          <template v-else><DownloadIcon data-icon="inline-start" />Grab</template>
        </Button>
        <CopyMagnetButton
          v-if="isAdmin"
          class="flex-1"
          :release-name="row.name"
          :link="() => magnetOf(row.id)"
        />
      </div>
    </li>
  </ul>
</template>
