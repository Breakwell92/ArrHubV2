<script setup lang="ts">
import ToggleSwitch from '@/features/library/ToggleSwitch.vue';

/** The library's switch, with an invisible margin that makes it big enough to touch. */
const checked = defineModel<boolean>({ required: true });
defineProps<{ disabled?: boolean }>();
</script>

<template>
  <ToggleSwitch
    v-model="checked"
    :disabled
    class="relative after:absolute after:-inset-3.5 after:rounded-full"
  />
</template>
