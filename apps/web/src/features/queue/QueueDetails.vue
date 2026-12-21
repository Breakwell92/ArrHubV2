<script setup lang="ts">
import { BanIcon, ExternalLinkIcon, RefreshCwIcon, SearchIcon, Trash2Icon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import PickReason from '@/features/language-verdict/PickReason.vue';
import VerdictSignals from '@/features/language-verdict/VerdictSignals.vue';
import { toneText } from './format';
import type { QueueRow } from './rows';
import { type QueueAction, queueActions } from './status';

/** Everything about a download that its row leaves out, and what can be done with it. */
defineProps<{ row: QueueRow }>();
const emit = defineEmits<{ action: [action: QueueAction] }>();

const icons = { remove: Trash2Icon, blocklist: BanIcon, searchAgain: RefreshCwIcon };
const order: QueueAction[] = ['remove', 'blocklist', 'searchAgain'];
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

    <div class="flex flex-col gap-1 md:flex-row md:flex-wrap md:items-center md:gap-2">
      <div class="flex flex-wrap gap-2">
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
