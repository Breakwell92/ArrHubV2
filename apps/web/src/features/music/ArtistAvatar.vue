<script setup lang="ts">
import { cn } from 'cn';
import { computed, type HTMLAttributes } from 'vue';
import { initialsOf } from './format';

/** A round tile with an artist's initials, as MusicBrainz has no pictures of them. */
const props = defineProps<{ name: string; class?: HTMLAttributes['class'] }>();

// The same name always gets the same shade of the accent.
const shade = computed(() => {
  const sum = Array.from(props.name).reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return ['bg-primary/14', 'bg-primary/22', 'bg-primary/30'][sum % 3];
});
</script>

<template>
  <span
    :class="
      cn(
        'flex size-12 shrink-0 items-center justify-center rounded-full font-bold text-brand',
        shade,
        props.class,
      )
    "
    aria-hidden="true"
  >
    {{ initialsOf(name) }}
  </span>
</template>
