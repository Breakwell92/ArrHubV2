<script setup lang="ts">
import { Switch } from '@/components/ui/switch';

/**
 * shadcn-vue's Switch, made to show its state. Its classes use the `data-checked` and
 * `data-unchecked` variants, which Reka doesn't set and the theme doesn't define yet, so they are
 * spelled out here. Once theme.css has those variants, use Switch directly and delete this.
 */
const checked = defineModel<boolean>({ required: true });
defineProps<{ disabled?: boolean }>();
</script>

<template>
  <Switch
    v-model="checked"
    :disabled
    class="data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80 [&[data-state=checked]>span]:translate-x-[calc(100%-2px)]"
  />
</template>
