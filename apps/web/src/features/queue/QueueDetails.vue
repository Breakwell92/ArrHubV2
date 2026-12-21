<script setup lang="ts">
import {
  BanIcon,
  ExternalLinkIcon,
  FolderInputIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
} from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import PickReason from '@/features/language-verdict/PickReason.vue';
import VerdictSignals from '@/features/language-verdict/VerdictSignals.vue';
import { toneText } from './format';
import { describeRetry } from './import-retry';
import type { QueueRow } from './rows';
import { type QueueAction, queueActions } from './status';

/** Everything about a download that its row leaves out, and what can be done with it. */
const props = defineProps<{ row: QueueRow }>();
const emit = defineEmits<{ action: [action: QueueAction]; retry: [] }>();

const icons = { remove: Trash2Icon, blocklist: BanIcon, searchAgain: RefreshCwIcon };
const order: QueueAction[] = ['remove', 'blocklist', 'searchAgain'];

const retrying = computed(() => props.row.retry?.state === 'running');
const retryTone = computed(() => {
  const state = props.row.retry?.state;
  if (state === 'imported') return toneText.brand;
  if (state === 'failed') return toneText.destructive;
  return 'text-muted-foreground';
});
</script>

<template>
  <div class="flex flex-col gap-3 border-t border-border/60 px-3 py-3 text-sm">
    <dl
      class="grid max-w-3xl grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs md:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]"
    >
      <dt class="text-muted-foreground">Done</dt>
      <dd class="tabular-nums" data-testid="size">
        {{ row.size }} · <span data-testid="percent">{{ row.percent }}</span>
      </dd>

      <dt class="text-muted-foreground">State</dt>
      <dd class="font-medium" :class="toneText[row.state.tone]" data-testid="state">
        {{ row.state.label }}
      </dd>

      <template v-if="row.quality">
        <dt class="text-muted-foreground">Quality</dt>
        <dd>{{ row.quality }}</dd>
      </template>

      <template v-if="row.item.seeders !== undefined">
        <dt class="text-muted-foreground">Seeders</dt>
        <dd class="tabular-nums">{{ row.item.seeders }}</dd>
      </template>

      <template v-if="row.importResult">
        <dt class="text-muted-foreground">Import</dt>
        <dd class="font-medium" :class="toneText[row.importResult.tone]" data-testid="import">
          {{ row.importResult.label }}
        </dd>
      </template>

      <template v-if="row.languageCheck">
        <dt class="text-muted-foreground">Language check</dt>
        <dd data-testid="language-check">
          <span class="font-medium" :class="toneText[row.languageCheck.tone]">
            {{ row.languageCheck.label }}
          </span>
          <template v-if="row.languageCheck.note"> · {{ row.languageCheck.note }}</template>
        </dd>
      </template>

      <dt class="text-muted-foreground">Release</dt>
      <dd class="break-all md:col-span-3" data-testid="release">{{ row.item.torrentName }}</dd>

      <template v-if="row.error">
        <dt class="text-destructive">Error</dt>
        <dd class="break-words text-destructive md:col-span-3" data-testid="error">
          {{ row.error }}
        </dd>
      </template>
    </dl>

    <PickReason v-if="row.item.pick" class="max-w-3xl text-xs" :pick="row.item.pick" />

    <section
      v-if="row.verdict"
      class="flex max-w-3xl flex-col gap-2"
      aria-label="Why this language"
      data-testid="language-why"
    >
      <h3 class="text-xs text-muted-foreground">Why this language</h3>
      <VerdictSignals :verdict="row.verdict" />
    </section>

    <!-- Announced when it changes, and kept once the retry has ended. -->
    <p
      v-if="row.retry"
      role="status"
      class="max-w-3xl text-xs font-medium break-words"
      :class="retryTone"
      data-testid="retry-result"
    >
      {{ describeRetry(row.retry) }}
    </p>

    <div class="flex flex-col gap-1 md:flex-row md:flex-wrap md:items-center md:gap-2">
      <div class="flex flex-wrap gap-2">
        <Button
          v-if="row.canRetryImport || retrying"
          size="sm"
          :disabled="retrying"
          @click="emit('retry')"
        >
          <Spinner v-if="retrying" data-icon="inline-start" />
          <FolderInputIcon v-else data-icon="inline-start" />
          {{ retrying ? 'Importing…' : 'Retry import' }}
        </Button>
        <Button
          v-for="action in order"
          :key="action"
          size="sm"
          :variant="action === 'searchAgain' ? 'outline' : 'destructive'"
          @click="emit('action', action)"
        >
          <component :is="icons[action]" data-icon="inline-start" />
          {{ queueActions[action].menu }}…
        </Button>
      </div>
      <div class="-mx-2.5 flex flex-wrap gap-x-1 md:mx-0">
        <Button size="sm" variant="ghost" as-child>
          <RouterLink :to="{ path: '/search', query: { titleId: row.item.titleId } }">
            <SearchIcon data-icon="inline-start" />
            Pick a release
          </RouterLink>
        </Button>
        <Button size="sm" variant="ghost" as-child>
          <RouterLink :to="`/library/${row.item.titleId}`">
            <ExternalLinkIcon data-icon="inline-start" />
            Open in library
          </RouterLink>
        </Button>
      </div>
    </div>
  </div>
</template>
