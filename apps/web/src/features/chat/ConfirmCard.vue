<script setup lang="ts">
import { ShieldQuestionIcon } from '@lucide/vue';
import { useIntervalFn, useNow } from '@vueuse/core';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import type { ConfirmItem } from './transcript';

/**
 * The AI wants to change something, such as grab a release. Nothing happens until Yes. No answer
 * by the time the countdown ends counts as No.
 */
const props = defineProps<{ item: ConfirmItem; answering: boolean }>();
const emit = defineEmits<{ answer: [confirm: boolean] }>();

const now = useNow({ scheduler: (tick) => useIntervalFn(tick, 1000) });

const secondsLeft = computed(() =>
  Math.max(0, Math.ceil((Date.parse(props.item.expiresAt) - now.value.getTime()) / 1000)),
);
const open = computed(() => props.item.outcome === undefined && secondsLeft.value > 0);
const countdown = computed(() => {
  const minutes = Math.floor(secondsLeft.value / 60);
  const seconds = secondsLeft.value % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
});

const outcomes = {
  accepted: 'You said yes.',
  declined: 'You said no. Nothing changed.',
  timed_out: 'No answer in time, so nothing changed.',
  cancelled: 'Cancelled. Nothing changed.',
};
const outcomeText = computed(() => {
  if (props.item.outcome) return outcomes[props.item.outcome];
  return open.value ? undefined : outcomes.timed_out;
});
</script>

<template>
  <article
    class="flex flex-col gap-3 rounded-xl bg-card p-3 text-sm ring-1"
    :class="open ? 'ring-primary/50' : 'ring-foreground/10'"
    data-testid="confirm-card"
    :data-outcome="item.outcome ?? (open ? 'waiting' : 'timed_out')"
    :aria-labelledby="`${item.id}-question`"
  >
    <header class="flex items-start gap-3">
      <span
        class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/14 text-brand"
        aria-hidden="true"
      >
        <ShieldQuestionIcon class="size-4.5" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 :id="`${item.id}-question`" class="font-semibold">
          Confirm before it changes anything
        </h3>
        <p class="break-words text-muted-foreground" data-testid="confirm-message">
          {{ item.message }}
        </p>
      </div>
    </header>

    <div v-if="open" class="flex items-center gap-2">
      <Button
        class="h-11 flex-1 sm:flex-none md:h-9"
        :disabled="answering"
        data-testid="confirm-yes"
        @click="emit('answer', true)"
      >
        <Spinner v-if="answering" data-icon="inline-start" />
        Yes
      </Button>
      <Button
        variant="outline"
        class="h-11 flex-1 sm:flex-none md:h-9"
        :disabled="answering"
        data-testid="confirm-no"
        @click="emit('answer', false)"
      >
        No
      </Button>
      <span
        class="ml-auto text-xs text-muted-foreground tabular-nums"
        data-testid="confirm-countdown"
        :aria-label="`${String(secondsLeft)} seconds left to answer`"
      >
        {{ countdown }}
      </span>
    </div>
    <p v-else class="text-xs text-muted-foreground" role="status" data-testid="confirm-outcome">
      {{ outcomeText }}
    </p>
  </article>
</template>
