<script setup lang="ts">
import AppLogo from '@/layouts/AppLogo.vue';
</script>

<!-- Placeholder. Pairing replaces this (DEV-336). -->
<template>
  <main class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
    <AppLogo wordmark />
    <h1 class="text-[22px] font-bold">This device isn't paired</h1>
    <p class="max-w-sm text-muted-foreground">
      Pairing a device with your ArrHub server will be here.
    </p>
  </main>
</template>
