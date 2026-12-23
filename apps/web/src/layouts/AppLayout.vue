<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { computed, onScopeDispose } from 'vue';
import { RouterView } from 'vue-router';
import { livePaused, startLiveEvents } from '@/api/live-events';
import ChatDock from '@/features/chat/ChatDock.vue';
import { useMusicPlayer } from '@/features/music/player-store';
import PlayerBar from '@/features/music/PlayerBar.vue';
import { isAdmin } from '@/stores/session';
import AppSidebar from './AppSidebar.vue';
import BottomNav from './BottomNav.vue';
import RefreshPrompt from './RefreshPrompt.vue';
import { useNavigation } from './useNavigation';

const items = useNavigation();
const wide = useMediaQuery('(min-width: 768px)');

// Only these screens have live events. Signing in opens the layout again, with a new connection.
onScopeDispose(startLiveEvents());

// A reload always gets the server's page, and the new service worker takes over by itself.
const refresh = () => {
  window.location.reload();
};

const player = useMusicPlayer();
// Signing out leaves the layout, and the music stops with it.
onScopeDispose(player.close);
// Everything fixed to the bottom of the screen moves up to make room for the player.
const playerSpace = computed(() =>
  player.queue
    ? {
        '--player-space': '4.25rem',
        '--bottom-nav-height': 'calc(var(--nav-row-height) + 4.25rem)',
      }
    : undefined,
);
</script>

<template>
  <div
    class="flex min-h-dvh"
    :style="playerSpace"
    :class="
      wide
        ? 'pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
        : 'pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))]'
    "
  >
    <AppSidebar v-if="wide" :items :paused="livePaused" />
    <main class="flex min-w-0 flex-1 flex-col">
      <RouterView />
      <PlayerBar v-if="wide && player.queue" class="sticky bottom-0 z-20 mt-auto" />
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
      <PlayerBar
        v-if="player.queue"
        class="fixed inset-x-0 bottom-[calc(var(--nav-row-height)+env(safe-area-inset-bottom))] z-30"
      />
      <BottomNav :items />
    </template>
    <RefreshPrompt @refresh="refresh" />
  </div>
</template>
