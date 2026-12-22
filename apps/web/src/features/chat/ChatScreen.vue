<script setup lang="ts">
import ChatPanel from './ChatPanel.vue';

/**
 * The chat as a screen of its own. On a phone it fills everything above the bottom bar; on a
 * desktop it sits in a column, and the side panel (ChatDock) stays out of the way.
 */
</script>

<template>
  <div
    class="flex h-[calc(100dvh-var(--bottom-nav-height)-env(safe-area-inset-bottom))] flex-col pt-[env(safe-area-inset-top)] md:h-[calc(100dvh-var(--player-space))] md:pt-0"
  >
    <div class="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col md:border-x">
      <ChatPanel />
    </div>
  </div>
</template>
