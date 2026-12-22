<script setup lang="ts">
import { MessageSquareIcon, PanelRightCloseIcon } from '@lucide/vue';
import { useLocalStorage } from '@vueuse/core';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Button } from '@/components/ui/button';
import ChatPanel from './ChatPanel.vue';

/**
 * The chat beside whatever screen is open, for a desktop. The app layout shows it on wide screens
 * only. A button opens it, and it stays open from screen to screen until closed. The chat's own
 * screen has the chat already, so neither shows there.
 */
const open = useLocalStorage('arrhub.chat-dock-open', false);
const route = useRoute();
const onChatScreen = computed(() => route.name === 'chat');
</script>

<template>
  <template v-if="!onChatScreen">
    <aside
      v-if="open"
      class="sticky top-0 flex h-dvh w-100 shrink-0 flex-col border-l bg-background"
      aria-label="AI chat"
      data-testid="chat-dock"
    >
      <ChatPanel>
        <template #actions>
          <Button variant="ghost" size="icon" aria-label="Close the AI chat" @click="open = false">
            <PanelRightCloseIcon />
          </Button>
        </template>
      </ChatPanel>
    </aside>
    <Button
      v-else
      class="fixed right-6 bottom-[calc(var(--player-space)+1.5rem)] z-20 h-11 rounded-full px-4 shadow-lg"
      data-testid="chat-dock-open"
      @click="open = true"
    >
      <MessageSquareIcon data-icon="inline-start" />
      Ask AI
    </Button>
  </template>
</template>
