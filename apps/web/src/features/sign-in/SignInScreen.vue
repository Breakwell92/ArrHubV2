<script setup lang="ts">
import { ApiError } from '@arrhub/contracts/client';
import { shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, signedIn } from '@/api';
import { clearDeviceToken, setDeviceToken } from '@/api/device-token';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { problemMessage } from '@/features/settings/_shared/problem';
import AppLogo from '@/layouts/AppLogo.vue';
import { clearSession } from '@/stores/session';
import { enterAs } from './enter';
import { describeDevice } from './this-device';

const route = useRoute();
const router = useRouter();

const withToken = shallowRef(false);
const name = shallowRef('');
const password = shallowRef('');
const token = shallowRef('');
const sending = shallowRef(false);
const failure = shallowRef<string>();

const leave = async () => {
  const { next } = route.query;
  // A path in this app only, never another site.
  const back = typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/films';
  await router.replace(back);
};

const signIn = async () => {
  if (sending.value) return;
  failure.value = undefined;
  if (withToken.value) {
    clearSession();
    signedIn();
    setDeviceToken(token.value.trim());
    await leave();
    return;
  }
  sending.value = true;
  try {
    // An old token would be sent along, and decide who this is.
    clearDeviceToken();
    enterAs(
      await api.session.signIn({
        body: {
          name: name.value.trim(),
          password: password.value,
          device: describeDevice(navigator.userAgent),
        },
      }),
    );
    await leave();
  } catch (reason) {
    failure.value =
      reason instanceof ApiError && reason.status === 401
        ? "That name and password don't match."
        : problemMessage(reason);
  } finally {
    sending.value = false;
  }
};

const switchWay = () => {
  withToken.value = !withToken.value;
  failure.value = undefined;
};
</script>

<template>
  <main class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
    <AppLogo wordmark />
    <h1 class="text-[22px] font-bold">Sign in</h1>
    <p class="max-w-sm text-muted-foreground">
      <template v-if="withToken">Use the admin token this server was set up with.</template>
      <template v-else>New here? Ask whoever runs this server for an invite.</template>
    </p>
    <form class="flex w-full max-w-sm flex-col gap-4" @submit.prevent="signIn">
      <Field v-if="withToken">
        <FieldLabel for="sign-in-token" class="-mb-2 min-h-11">Admin token</FieldLabel>
        <Input
          id="sign-in-token"
          v-model="token"
          type="password"
          autocomplete="off"
          required
          class="h-11"
        />
      </Field>
      <template v-else>
        <Field>
          <FieldLabel for="sign-in-name" class="-mb-2 min-h-11">Name</FieldLabel>
          <Input
            id="sign-in-name"
            v-model="name"
            autocomplete="username"
            autocapitalize="words"
            spellcheck="false"
            maxlength="60"
            required
            class="h-11"
          />
        </Field>
        <Field>
          <FieldLabel for="sign-in-password" class="-mb-2 min-h-11">Password</FieldLabel>
          <Input
            id="sign-in-password"
            v-model="password"
            type="password"
            autocomplete="current-password"
            maxlength="200"
            required
            class="h-11"
          />
        </Field>
      </template>
      <p v-if="failure" role="alert" class="text-left text-sm text-destructive">{{ failure }}</p>
      <Button type="submit" size="lg" class="h-11" :disabled="sending">
        <Spinner v-if="sending" data-icon="inline-start" />
        Sign in
      </Button>
    </form>
    <Button variant="link" class="h-11 text-muted-foreground" @click="switchWay">
      {{ withToken ? 'Use a name and password' : 'Use the admin token instead' }}
    </Button>
  </main>
</template>
