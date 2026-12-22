<script setup lang="ts">
import { describeDevice } from '@/features/sign-in/this-device';

/** How to put ArrHub on the home screen of this phone. Shows nothing on a computer. */
const { platform = '' } = describeDevice(navigator.userAgent);
</script>

<template>
  <div
    v-if="platform === 'iPhone' || platform === 'iPad'"
    class="flex max-w-sm flex-col gap-2 text-muted-foreground"
  >
    <p>
      To use it like an app, tap <strong class="text-foreground">Share</strong> in Safari, then
      <strong class="text-foreground">Add to Home Screen</strong>.
    </p>
    <p>The app may ask for your name and password once more the first time you open it.</p>
  </div>
  <p v-else-if="platform === 'Android'" class="max-w-sm text-muted-foreground">
    To use it like an app, open your browser's menu, then tap
    <strong class="text-foreground">Add to home screen</strong> or
    <strong class="text-foreground">Install app</strong>.
  </p>
</template>
