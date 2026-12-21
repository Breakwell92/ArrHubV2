<script setup lang="ts">
import { SparklesIcon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';

/** Before the first message: what the AI can do, and a few things to try. */
const emit = defineEmits<{ pick: [prompt: string] }>();

const examples = [
  'What do I have in my library?',
  'Grab the first film',
  'What is downloading now?',
];
</script>

<template>
  <Empty class="border-0" data-testid="chat-empty">
    <EmptyHeader>
      <EmptyMedia variant="icon"><SparklesIcon /></EmptyMedia>
      <EmptyTitle>Ask the AI</EmptyTitle>
      <EmptyDescription>
        It can look at your library, search for releases and grab them. It asks you before it
        changes anything.
      </EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <ul class="flex w-full flex-col gap-2" aria-label="Examples">
        <li v-for="example in examples" :key="example">
          <Button
            variant="outline"
            class="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal md:min-h-9"
            data-testid="chat-example"
            @click="emit('pick', example)"
          >
            {{ example }}
          </Button>
        </li>
      </ul>
    </EmptyContent>
  </Empty>
</template>
