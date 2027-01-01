<script setup lang="ts">
import { ApiError } from '@arrhub/contracts/client';
import { CheckIcon, MagnetIcon } from '@lucide/vue';
import { nextTick, shallowRef, useTemplateRef } from 'vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { copyLink } from './magnets';

/** Copies a magnet link for a release, to share it. */
const props = defineProps<{
  releaseName: string;
  /** The link, or how to ask the server for it. */
  link: string | (() => Promise<string>);
  /** Only the icon, for a table. */
  compact?: boolean;
}>();

const busy = shallowRef(false);
const copied = shallowRef(false);
const error = shallowRef<string>();
/** Shown to copy by hand when there is no clipboard, such as over plain http. */
const shown = shallowRef<string>();
const linkField = useTemplateRef<HTMLInputElement>('linkField');

const copy = async () => {
  busy.value = true;
  error.value = undefined;
  shown.value = undefined;
  try {
    const link = typeof props.link === 'string' ? props.link : props.link();
    if (await copyLink(link)) {
      copied.value = true;
      setTimeout(() => (copied.value = false), 2500);
      return;
    }
    shown.value = await link;
    await nextTick();
    linkField.value?.focus();
    linkField.value?.select();
  } catch (reason) {
    error.value =
      reason instanceof ApiError ? reason.message : "The server couldn't be reached. Try again.";
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2">
    <Button
      variant="outline"
      :size="compact ? 'icon-sm' : 'sm'"
      :class="compact ? 'self-end' : 'h-11 md:h-8'"
      :disabled="busy"
      :aria-label="copied ? 'Copied' : `Copy magnet link for ${releaseName}`"
      title="Copy magnet link"
      @click="copy"
    >
      <Spinner v-if="busy" :data-icon="compact ? undefined : 'inline-start'" />
      <component
        :is="copied ? CheckIcon : MagnetIcon"
        v-else
        :data-icon="compact ? undefined : 'inline-start'"
        aria-hidden="true"
      />
      <template v-if="!compact">{{ copied ? 'Copied' : 'Copy magnet link' }}</template>
    </Button>
    <span role="status" class="sr-only">{{ copied ? 'Copied' : '' }}</span>
    <p v-if="error" role="alert" class="text-xs break-words whitespace-normal text-destructive">
      {{ error }}
    </p>
    <input
      v-if="shown"
      ref="linkField"
      :value="shown"
      readonly
      aria-label="Magnet link"
      class="h-11 w-full min-w-0 rounded-md border bg-background px-3 text-sm md:h-9"
      @focus="($event.target as HTMLInputElement).select()"
    />
  </div>
</template>
