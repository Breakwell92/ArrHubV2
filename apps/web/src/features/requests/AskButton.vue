<script setup lang="ts">
import type { MetadataResult } from '@arrhub/contracts';
import { CircleCheckIcon, HandIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { keyOf } from '@/features/discover/discover-store';
import { useRequestsStore } from './requests-store';

/** Lets a member ask for a title, and shows that they did. */
const props = defineProps<{ result: MetadataResult; compact?: boolean }>();

const store = useRequestsStore();
store.keepFresh();
const key = computed(() => keyOf(props.result));
const busy = computed(() => store.busy.has(key.value));
const asked = computed(() => store.requestOf(props.result)?.status === 'waiting');
const failure = computed(() => store.failures[key.value]);
const label = computed(() =>
  asked.value ? `You asked for ${props.result.title}` : `Ask for ${props.result.title}`,
);
</script>

<template>
  <Button
    v-if="compact && store.canAsk(result)"
    size="icon"
    variant="secondary"
    class="rounded-full bg-background/85 shadow-sm backdrop-blur-sm hover:bg-background"
    :aria-label="failure ? `${label}. ${failure}` : label"
    :title="failure ?? label"
    :disabled="busy || asked"
    @click="store.ask(key, result)"
  >
    <Spinner v-if="busy" />
    <CircleCheckIcon v-else-if="asked" class="text-brand" />
    <HandIcon v-else :class="failure && 'text-destructive'" />
  </Button>
  <div v-else-if="!compact && store.canAsk(result)" class="flex flex-col items-start gap-2">
    <Button :disabled="busy || asked" @click="store.ask(key, result)">
      <Spinner v-if="busy" data-icon="inline-start" />
      <CircleCheckIcon v-else-if="asked" data-icon="inline-start" />
      <HandIcon v-else data-icon="inline-start" />
      {{ asked ? 'Asked, waiting for an answer' : 'Ask for this' }}
    </Button>
    <p v-if="failure" class="text-sm text-destructive" role="alert">{{ failure }}</p>
  </div>
</template>
