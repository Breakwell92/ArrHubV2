<script setup lang="ts">
import { shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { setDeviceToken } from '@/api/device-token';
import { Button } from '@/components/ui/button';
import AppLogo from '@/layouts/AppLogo.vue';

// Only a server with an admin token sends anyone here. Pairing replaces the token (DEV-336).
const route = useRoute();
const router = useRouter();
const token = shallowRef('');

const signIn = async () => {
  setDeviceToken(token.value.trim());
  const { next } = route.query;
  // A path in this app only, never another site.
  const back = typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/library';
  await router.replace(back);
};
</script>

<template>
  <main class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
    <AppLogo wordmark />
    <h1 class="text-[22px] font-bold">Sign in</h1>
    <p class="max-w-sm text-muted-foreground">
      This server asks for its admin token. Pairing a device will be here later.
    </p>
    <form class="flex w-full max-w-sm flex-col gap-3" @submit.prevent="signIn">
      <label class="flex min-h-11 flex-col gap-1.5 text-left text-sm font-medium">
        Admin token
        <input
          v-model="token"
          type="password"
          autocomplete="current-password"
          required
          class="h-11 rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </label>
      <Button type="submit" size="lg" class="h-11">Sign in</Button>
    </form>
  </main>
</template>
