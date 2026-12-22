<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { onScopeDispose } from 'vue';
import { RouterView } from 'vue-router';
import { livePaused, startLiveEvents } from '@/api/live-events';
import ChatDock from '@/features/chat/ChatDock.vue';
import { isAdmin } from '@/stores/session';
import AppSidebar from './AppSidebar.vue';
import BottomNav from './BottomNav.vue';
import { useNavigation } from './useNavigation';

const items = useNavigation();
const wide = useMediaQuery('(min-width: 768px)');

// Only these screens have live events. Signing in opens the layout again, with a new connection.
onScopeDispose(startLiveEvents());
</script>

<template>
  <div
    class="flex min-h-dvh"
    :class="
      wide
        ? 'pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
        : 'pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))]'
    "
  >
    <AppSidebar v-if="wide" :items :paused="livePaused" />
    <main class="flex min-w-0 flex-1 flex-col">
      <RouterView />
    </main>
    <ChatDock v-if="wide && isAdmin" />
    <template v-if="!wide">
      <p
        v-if="livePaused"
        role="status"
        class="fixed bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] left-1/2 z-30 mb-2 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-popover px-3 py-1 text-xs whitespace-nowrap text-muted-foreground"
      >
        <span class="size-2 rounded-full bg-warning" />
        Live updates paused
      </p>
      <BottomNav :items />
    </template>
  </div>
</template>
