<script setup lang="ts">
import { chatMessageMaxLength } from '@arrhub/contracts';
import { SendHorizontalIcon, SquareIcon } from '@lucide/vue';
import { computed, useTemplateRef } from 'vue';
import { Button } from '@/components/ui/button';

/**
 * Where the user types. Enter sends and Shift+Enter starts a new line. While a turn runs, Send
 * becomes Stop. The draft is a model, so the empty state's examples can fill it in.
 */
const props = defineProps<{ running: boolean; canStop: boolean; disabled: boolean }>();
const emit = defineEmits<{ send: [text: string]; stop: [] }>();
const draft = defineModel<string>({ required: true });

const input = useTemplateRef<HTMLTextAreaElement>('input');

const canSend = computed(() => !props.disabled && !props.running && draft.value.trim() !== '');

const submit = () => {
  if (!canSend.value) return;
  emit('send', draft.value);
};

const onKeydown = (event: KeyboardEvent) => {
  // Not while an input method is composing, such as for Japanese.
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  submit();
};

/** Puts the cursor in the box. */
const focus = () => {
  input.value?.focus();
};
defineExpose({ focus });
</script>

<template>
  <form class="flex items-end gap-2" data-testid="chat-composer" @submit.prevent="submit">
    <textarea
      id="chat-message"
      ref="input"
      v-model="draft"
      aria-label="Message to the AI"
      rows="1"
      :maxlength="chatMessageMaxLength"
      :disabled
      placeholder="Ask the AI to find, search or grab"
      enterkeyhint="send"
      class="field-sizing-content max-h-40 min-h-11 w-full min-w-0 resize-none rounded-md border border-input bg-transparent px-3 py-2.5 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 md:py-1.5 md:text-sm dark:bg-input/30"
      @keydown="onKeydown"
    />
    <Button
      v-if="running && canStop"
      type="button"
      variant="outline"
      size="icon-lg"
      class="size-11 md:size-9"
      aria-label="Stop"
      data-testid="chat-stop"
      @click="emit('stop')"
    >
      <SquareIcon />
    </Button>
    <Button
      v-else
      type="submit"
      size="icon-lg"
      class="size-11 md:size-9"
      aria-label="Send"
      :disabled="!canSend"
      data-testid="chat-send"
    >
      <SendHorizontalIcon />
    </Button>
  </form>
</template>
