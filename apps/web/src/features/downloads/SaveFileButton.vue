<script setup lang="ts">
import type { FileLinks } from '@arrhub/contracts';
import { DownloadIcon } from '@lucide/vue';
import { Button, type ButtonVariants } from '@/components/ui/button';
import { isExpired, saveFile } from './links';

/**
 * A real `<a download>`, so the browser's download manager takes the file. Links that have run
 * out are asked for again first, with `renew`.
 */
const props = defineProps<{
  links: FileLinks;
  renew: () => Promise<FileLinks | undefined>;
  label?: string;
  variant?: ButtonVariants['variant'];
  size?: ButtonVariants['size'];
}>();
const emit = defineEmits<{ saved: [] }>();

const onClick = async (event: MouseEvent) => {
  if (!isExpired(props.links)) {
    emit('saved');
    return;
  }
  event.preventDefault();
  const renewed = await props.renew();
  if (!renewed) return;
  saveFile(renewed);
  emit('saved');
};
</script>

<template>
  <Button as-child :variant :size>
    <a :href="links.downloadUrl" :download="links.fileName" @click="onClick">
      <DownloadIcon data-icon="inline-start" aria-hidden="true" />
      {{ label ?? 'Save to this device' }}
    </a>
  </Button>
</template>
