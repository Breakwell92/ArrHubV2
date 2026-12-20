<script setup lang="ts">
import type { Component } from 'vue';
import { type RouteLocationRaw, RouterLink } from 'vue-router';
import { Button, type ButtonVariants } from '@/components/ui/button';
import { useScreenLink } from './links';

/** A button to another screen. Until that screen is built, it is greyed out and says so. */
const props = defineProps<{
  to: RouteLocationRaw;
  label: string;
  icon: Component;
  variant?: ButtonVariants['variant'];
  size?: ButtonVariants['size'];
  /** Shows only the icon, with the label for screen readers and as a tooltip. */
  iconOnly?: boolean;
}>();

const link = useScreenLink(() => props.to);
</script>

<template>
  <Button
    v-if="link.available"
    as-child
    :variant
    :size="iconOnly ? 'icon' : size"
    :title="iconOnly ? label : undefined"
  >
    <RouterLink :to="link.to" :aria-label="iconOnly ? label : undefined">
      <component :is="icon" data-icon="inline-start" />
      <span v-if="!iconOnly">{{ label }}</span>
    </RouterLink>
  </Button>
  <Button
    v-else
    :variant
    :size="iconOnly ? 'icon' : size"
    disabled
    :title="`${label}: coming soon`"
    :aria-label="`${label} (coming soon)`"
  >
    <component :is="icon" data-icon="inline-start" />
    <span v-if="!iconOnly">{{ label }}</span>
  </Button>
</template>
