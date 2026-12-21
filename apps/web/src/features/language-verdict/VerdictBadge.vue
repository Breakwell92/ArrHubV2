<script setup lang="ts">
import type { LanguageMatch, LanguageVerdict } from '@arrhub/contracts';
import {
  AudioLinesIcon,
  CaptionsIcon,
  CircleHelpIcon,
  LanguagesIcon,
  Volume2Icon,
} from '@lucide/vue';
import { computed } from 'vue';
import { Badge } from '@/components/ui/badge';
import {
  defaultThreshold,
  formatConfidence,
  kindLabels,
  matchLabels,
  verdictKind,
  type VerdictKind,
} from './verdict';

/**
 * A release's language at a glance: what its audio comes to, and how sure V2 is. Where the screen
 * knows how it meets the title's preference, the colour says so: green wanted, amber a fallback,
 * red not wanted. Without that it stays neutral. Unsure is always amber, as V2 holds those.
 */
const props = withDefaults(
  defineProps<{
    verdict: LanguageVerdict;
    match?: LanguageMatch | undefined;
    /** The short label, for a table column or a queue row. */
    compact?: boolean;
    threshold?: number;
  }>(),
  { match: undefined, compact: false, threshold: defaultThreshold },
);

const icons = {
  english: Volume2Icon,
  dual: LanguagesIcon,
  subtitles: CaptionsIcon,
  original: AudioLinesIcon,
  unsure: CircleHelpIcon,
} satisfies Record<VerdictKind, unknown>;

const tones: Record<LanguageMatch | 'neutral' | 'unsure', string> = {
  match: 'bg-primary/14 text-brand',
  fallback: 'bg-warning/15 text-warning',
  no_match: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
  neutral: 'bg-secondary text-secondary-foreground',
  unsure: 'border-warning/60 bg-transparent text-warning',
};

const kind = computed(() => verdictKind(props.verdict, props.threshold));
const label = computed(() => kindLabels[kind.value][props.compact ? 'short' : 'label']);
const tone = computed(() =>
  kind.value === 'unsure' ? tones.unsure : tones[props.match ?? 'neutral'],
);
</script>

<template>
  <Badge
    :class="tone"
    class="tabular-nums"
    data-testid="language-badge"
    :data-kind="kind"
    :data-match="match"
  >
    <component :is="icons[kind]" data-icon="inline-start" aria-hidden="true" />
    {{ label }}
    <span class="font-normal opacity-80">{{ formatConfidence(verdict.confidence) }}</span>
    <span v-if="match" class="sr-only">, {{ matchLabels[match] }}</span>
  </Badge>
</template>
