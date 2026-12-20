<script setup lang="ts">
import { RotateCwIcon } from '@lucide/vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { problemMessage } from './problem';

/**
 * What a settings page shows before its data is in: a placeholder while it loads, or why it
 * didn't load with a way to try again. The page itself goes in the slot.
 */
defineProps<{ state: 'loading' | 'error' | 'empty' | 'ready'; error: unknown }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div v-if="state === 'loading'" class="flex flex-col gap-3" aria-busy="true">
    <span class="sr-only">Loading</span>
    <Skeleton class="h-40 w-full rounded-xl" />
    <Skeleton class="h-24 w-full rounded-xl" />
  </div>
  <Alert v-else-if="state === 'error'" variant="destructive">
    <AlertTitle>This didn't load</AlertTitle>
    <AlertDescription class="flex flex-col items-start gap-3">
      {{ problemMessage(error) }}
      <Button variant="outline" class="h-11 md:h-9" @click="$emit('retry')">
        <RotateCwIcon data-icon="inline-start" />
        Try again
      </Button>
    </AlertDescription>
  </Alert>
  <slot v-else />
</template>
