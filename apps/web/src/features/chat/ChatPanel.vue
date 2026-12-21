<script setup lang="ts">
import { BotOffIcon, SquarePenIcon } from '@lucide/vue';
import { computed, onMounted, shallowRef, useTemplateRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import ChatComposer from './ChatComposer.vue';
import ChatEmpty from './ChatEmpty.vue';
import { useChatStore } from './chat-store';
import ChatTranscript from './ChatTranscript.vue';

/**
 * The AI chat: the conversation, and a box to type in. A phone shows it full screen and a desktop
 * in a side panel; both share the one conversation. `actions` sits in the header, such as Close.
 */
const store = useChatStore();
const draft = shallowRef('');
const composer = useTemplateRef<InstanceType<typeof ChatComposer>>('composer');

onMounted(() => {
  void store.open();
});

const empty = computed(() => store.items.length === 0);
const unavailableReason = computed(() =>
  store.available ? undefined : (store.status?.reason ?? 'No AI is set up'),
);

const send = (text: string) => {
  // Only the words in the box go up, as typed.
  draft.value = '';
  void store.send(text);
};

const useExample = (prompt: string) => {
  draft.value = prompt;
  composer.value?.focus();
};

const answer = (confirmId: string, confirm: boolean) => {
  void store.answer(confirmId, confirm);
};

const startNew = () => {
  draft.value = '';
  void store.startNew();
};
</script>

<template>
  <section
    class="flex min-h-0 flex-1 flex-col"
    aria-labelledby="chat-heading"
    data-testid="chat-panel"
  >
    <header class="flex min-h-14 items-center gap-2 border-b px-4 md:px-5">
      <h1 id="chat-heading" class="min-w-0 flex-1 truncate text-lg font-bold">AI chat</h1>
      <Button
        variant="ghost"
        class="h-11 md:h-9"
        :disabled="empty && !store.running"
        data-testid="chat-new"
        @click="startNew"
      >
        <SquarePenIcon data-icon="inline-start" />
        New conversation
      </Button>
      <slot name="actions" />
    </header>

    <Alert v-if="unavailableReason" class="mx-4 mt-4 w-auto md:mx-5" data-testid="chat-unavailable">
      <BotOffIcon />
      <AlertTitle>AI is unavailable</AlertTitle>
      <AlertDescription>
        <p>{{ unavailableReason }}. Set up a local model or a fallback to chat.</p>
        <RouterLink
          to="/settings/ai"
          class="font-medium text-brand underline-offset-4 hover:underline"
        >
          Open the AI settings
        </RouterLink>
      </AlertDescription>
    </Alert>

    <div v-if="empty" class="min-h-0 flex-1 overflow-y-auto">
      <ChatEmpty v-if="store.available" @pick="useExample" />
    </div>
    <ChatTranscript
      v-else
      :items="store.items"
      :running="store.running"
      :answering="store.answering"
      @answer="answer"
    />

    <div class="border-t px-4 py-3 md:px-5">
      <ChatComposer
        ref="composer"
        v-model="draft"
        :running="store.running"
        :can-stop="store.streaming"
        :disabled="!store.available"
        @send="send"
        @stop="store.stop"
      />
    </div>
  </section>
</template>
