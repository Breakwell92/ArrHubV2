<script setup lang="ts">
import { MessageSquareIcon } from '@lucide/vue';
import ScreenPlaceholder from '@/layouts/ScreenPlaceholder.vue';
</script>

<template>
  <ScreenPlaceholder
    title="AI chat"
    :icon="MessageSquareIcon"
    description="Chatting with the AI will be here."
  />
</template>
