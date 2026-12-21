<script setup lang="ts">
import type { LanguageVerdict } from '@arrhub/contracts';
import { computed } from 'vue';
import { Badge } from '@/components/ui/badge';
import { describeLanguages, formatConfidence, stageSignals } from './verdict';

/**
 * Every signal behind a verdict, stage by stage in the order the engine runs them. The stage that
 * decided is marked, and a stage with nothing to say is listed as not run.
 */
const props = defineProps<{ verdict: LanguageVerdict }>();

const rows = computed(() => stageSignals(props.verdict));
</script>

<template>
  <ol class="flex flex-col gap-2" aria-label="Signals, stage by stage">
    <li
      v-for="row in rows"
      :key="row.stage"
      class="flex flex-col gap-1 rounded-lg px-3 py-2"
      :class="row.decided ? 'bg-primary/8 ring-1 ring-brand/40' : 'ring-1 ring-foreground/10'"
      :data-stage="row.stage"
      :data-decided="row.decided || undefined"
    >
      <div class="flex items-center gap-2">
        <span class="font-medium" :class="row.signals.length === 0 && 'text-faint-foreground'">
          {{ row.label }}
        </span>
        <Badge v-if="row.decided" class="bg-primary/14 text-brand">Decided</Badge>
        <span v-if="row.signals.length === 0" class="ml-auto text-xs text-faint-foreground">
          Not run
        </span>
      </div>
      <p v-if="row.signals.length === 0" class="text-xs text-faint-foreground">{{ row.about }}</p>
      <div
        v-for="(signal, index) in row.signals"
        :key="index"
        class="flex flex-col gap-0.5 text-xs"
        data-testid="signal"
      >
        <p class="flex items-baseline gap-2">
          <span class="flex-1 text-foreground">{{ describeLanguages(signal) }}</span>
          <span class="shrink-0 text-muted-foreground tabular-nums">
            {{ formatConfidence(signal.confidence) }} sure
          </span>
        </p>
        <p v-for="reason in signal.reasons" :key="reason" class="text-muted-foreground">
          {{ reason }}
        </p>
        <p v-if="signal.evidence" class="font-mono break-all text-faint-foreground">
          {{ signal.evidence }}
        </p>
      </div>
    </li>
  </ol>
</template>
