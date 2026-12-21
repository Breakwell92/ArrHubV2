<script setup lang="ts">
import type { FileLinks } from '@arrhub/contracts';
import { DownloadIcon } from '@lucide/vue';
import { Button, type ButtonVariants } from '@/components/ui/button';
import { isExpired, saveFile } from './links';

/** What saving needs: a file's links, or a ready smaller copy's. */
type SavableLinks = Pick<FileLinks, 'downloadUrl' | 'fileName' | 'expiresAt'>;

/**
 * A real `<a download>`, so the browser's download manager takes the file. Links that have run
 * out are asked for again first, with `renew`.
 */
const props = defineProps<{
  links: SavableLinks;
  renew: () => Promise<SavableLinks | undefined>;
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
