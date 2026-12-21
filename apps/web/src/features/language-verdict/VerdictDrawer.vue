<script setup lang="ts">
import type { LanguageMatch, LanguageVerdict } from '@arrhub/contracts';
import { useMediaQuery } from '@vueuse/core';
import { computed } from 'vue';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import PickReason from './PickReason.vue';
import VerdictBadge from './VerdictBadge.vue';
import VerdictSignals from './VerdictSignals.vue';
import {
  describeLanguages,
  matchLabels,
  type PickReason as PickDetails,
  stageLabel,
} from './verdict';

/**
 * Why V2 thinks a release has the audio it has: every signal, the stage that decided and, for the
 * release V2 picked, why it picked it. From the bottom on a phone, from the side on a wide screen.
 */
const props = defineProps<{
  verdict: LanguageVerdict;
  match?: LanguageMatch | undefined;
  releaseName: string;
  pick?: PickDetails | undefined;
}>();
const open = defineModel<boolean>('open', { default: false });
defineSlots<{ trigger?: () => unknown }>();

const wide = useMediaQuery('(min-width: 1024px)');
const summary = computed(() =>
  [
    describeLanguages(props.verdict),
    `decided by the ${stageLabel(props.verdict.decidingStage).toLowerCase()}`,
  ].join(', '),
);
</script>

<template>
  <Sheet v-model:open="open">
    <SheetTrigger v-if="$slots.trigger" as-child><slot name="trigger" /></SheetTrigger>
    <SheetContent
      :side="wide ? 'right' : 'bottom'"
      class="max-h-[88dvh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+1rem)] data-[side=bottom]:rounded-t-xl data-[side=right]:sm:max-w-md"
      data-testid="verdict-drawer"
    >
      <SheetHeader class="gap-2 pr-12">
        <SheetTitle>Why this language</SheetTitle>
        <SheetDescription class="break-all">{{ releaseName }}</SheetDescription>
      </SheetHeader>
      <div class="flex flex-col gap-4 px-4 text-sm">
        <div class="flex flex-col gap-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <VerdictBadge :verdict :match />
            <span v-if="match" class="text-xs text-muted-foreground">{{ matchLabels[match] }}</span>
          </div>
          <p class="text-muted-foreground">{{ summary }}.</p>
        </div>

        <PickReason v-if="pick" :pick />

        <section class="flex flex-col gap-2" aria-labelledby="verdict-signals-heading">
          <h3
            id="verdict-signals-heading"
            class="text-xs font-bold tracking-wider text-faint-foreground uppercase"
          >
            Signals
          </h3>
          <VerdictSignals :verdict />
        </section>
      </div>
    </SheetContent>
  </Sheet>
</template>
