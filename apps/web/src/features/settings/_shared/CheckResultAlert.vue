<script setup lang="ts">
import type { CheckResult } from '@arrhub/contracts';
import { CircleAlertIcon, CircleCheckIcon } from '@lucide/vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** The outcome of a connection test. */
defineProps<{ result: CheckResult }>();
</script>

<template>
  <Alert
    data-testid="check-result"
    :variant="result.ok ? 'default' : 'destructive'"
    :class="result.ok && 'border-brand/40'"
  >
    <CircleCheckIcon v-if="result.ok" class="text-brand" />
    <CircleAlertIcon v-else />
    <AlertTitle>{{ result.ok ? 'It works' : 'It did not work' }}</AlertTitle>
    <AlertDescription v-if="result.message">{{ result.message }}</AlertDescription>
  </Alert>
</template>
