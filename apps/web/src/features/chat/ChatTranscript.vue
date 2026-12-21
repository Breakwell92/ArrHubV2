<script setup lang="ts">
import { BotOffIcon, CircleAlertIcon, InfoIcon } from '@lucide/vue';
import { nextTick, useTemplateRef, watch } from 'vue';
import { Spinner } from '@/components/ui/spinner';
import ConfirmCard from './ConfirmCard.vue';
import ToolResultCard from './ToolResultCard.vue';
import type { ChatItem } from './transcript';

/**
 * The conversation, newest at the bottom. It follows new text while the reader is at the bottom,
 * and leaves them be if they scrolled up to read.
 */
const props = defineProps<{ items: ChatItem[]; running: boolean; answering: boolean }>();
const emit = defineEmits<{ answer: [confirmId: string, confirm: boolean] }>();

const scroller = useTemplateRef<HTMLElement>('scroller');
// Close enough to the bottom to keep following.
const followWithinPx = 80;

const atBottom = () => {
  const element = scroller.value;
  if (!element) return true;
  return element.scrollHeight - element.scrollTop - element.clientHeight < followWithinPx;
};

watch(
  () => props.items,
  async () => {
    const follow = atBottom();
    await nextTick();
    if (follow && scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
  },
  { flush: 'pre' },
);

const noticeIcons = { error: CircleAlertIcon, unavailable: BotOffIcon, info: InfoIcon };
const noticeTones = {
  error: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
  unavailable: 'bg-warning/15 text-warning',
  info: 'bg-secondary text-muted-foreground',
};
</script>

<template>
  <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
    <ol
      class="flex flex-col gap-3 px-4 py-4 md:px-5"
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      data-testid="chat-log"
    >
      <li v-for="item in items" :key="item.id" class="flex flex-col" :data-kind="item.kind">
        <p
          v-if="item.kind === 'user'"
          class="max-w-[85%] self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-primary-foreground"
          data-testid="user-message"
        >
          {{ item.text }}
        </p>
        <p
          v-else-if="item.kind === 'assistant'"
          class="max-w-[92%] self-start text-sm break-words whitespace-pre-wrap"
          data-testid="assistant-message"
        >
          {{ item.text }}
        </p>
        <ToolResultCard v-else-if="item.kind === 'tool'" :item :turn-running="running" />
        <ConfirmCard
          v-else-if="item.kind === 'confirm'"
          :item
          :answering
          @answer="(confirm) => emit('answer', item.confirmId, confirm)"
        />
        <p
          v-else
          class="flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
          :class="noticeTones[item.tone]"
          :role="item.tone === 'info' ? 'status' : 'alert'"
          data-testid="chat-notice"
          :data-tone="item.tone"
        >
          <component
            :is="noticeIcons[item.tone]"
            class="mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          <span>
            <template v-if="item.tone === 'unavailable'">AI is unavailable: </template
            >{{ item.text }}
          </span>
        </p>
      </li>
      <li
        v-if="running"
        class="flex items-center gap-2 text-xs text-muted-foreground"
        role="status"
      >
        <Spinner />
        Answering
      </li>
    </ol>
  </div>
</template>
