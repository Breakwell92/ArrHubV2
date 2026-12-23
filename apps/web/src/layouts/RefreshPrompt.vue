<script setup lang="ts">
import { RefreshCwIcon, XIcon } from '@lucide/vue';
import { useNewVersion } from '@/app/new-version';
import { Button } from '@/components/ui/button';

/**
 * Offers to load the new version when the server was updated while the app was open. On a phone it
 * sits above the round Add button some screens have.
 */
const { offered, dismiss } = useNewVersion();
const emit = defineEmits<{ refresh: [] }>();
</script>

<template>
  <div
    role="status"
    class="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+5.25rem)] z-40 flex justify-center px-4 md:bottom-[calc(var(--player-space)+1.5rem)]"
  >
    <div
      v-if="offered"
      class="pointer-events-auto flex items-center gap-2 rounded-xl border bg-popover py-2 pr-2 pl-4 text-sm text-popover-foreground shadow-lg"
      data-testid="refresh-prompt"
    >
      <span class="font-medium">ArrHub was updated</span>
      <Button class="ml-2 h-11 md:h-9" @click="emit('refresh')">
        <RefreshCwIcon data-icon="inline-start" />
        Refresh
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="size-11 md:size-9"
        aria-label="Not now"
        @click="dismiss"
      >
        <XIcon />
      </Button>
    </div>
  </div>
</template>
