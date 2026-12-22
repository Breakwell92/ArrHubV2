<script setup lang="ts">
import { ApiError } from '@arrhub/contracts/client';
import { computed, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { problemMessage } from '@/features/settings/_shared/problem';
import { enterAs } from '@/features/sign-in/enter';
import { describeDevice } from '@/features/sign-in/this-device';
import AppLogo from '@/layouts/AppLogo.vue';
import InstallTip from './InstallTip.vue';

/** What someone sees after opening their invite: they choose a password, and are in. */
const route = useRoute();
const router = useRouter();

const secret = route.hash.slice(1);
// Out of the address bar and the history, where someone could find it later.
if (secret) void router.replace({ name: 'join' });

const step = shallowRef<'reading' | 'password' | 'done' | 'invalid' | 'unread'>('reading');
const name = shallowRef('');
const failure = shallowRef<string>();

const fail = (reason: unknown) => {
  if (reason instanceof ApiError && reason.status === 404) step.value = 'invalid';
  else failure.value = problemMessage(reason);
};

const read = async () => {
  if (!secret) {
    step.value = 'invalid';
    return;
  }
  step.value = 'reading';
  failure.value = undefined;
  try {
    name.value = (await api.session.readInvite({ body: { secret } })).name;
    step.value = 'password';
  } catch (reason) {
    step.value = 'unread';
    fail(reason);
  }
};
void read();

const password = shallowRef('');
const visible = shallowRef(false);
const longEnough = computed(() => password.value.length >= 10);
const sending = shallowRef(false);
const join = async () => {
  if (sending.value || !longEnough.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    enterAs(
      await api.session.acceptInvite({
        body: { secret, password: password.value, device: describeDevice(navigator.userAgent) },
      }),
    );
    password.value = '';
    step.value = 'done';
  } catch (reason) {
    fail(reason);
  } finally {
    sending.value = false;
  }
};
</script>

<template>
  <main class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
    <AppLogo wordmark />

    <div v-if="step === 'reading'" role="status" class="flex items-center gap-2">
      <Spinner />
      Opening your invite
    </div>

    <template v-else-if="step === 'password'">
      <h1 class="text-[22px] font-bold">Hello {{ name }}</h1>
      <p class="max-w-sm text-muted-foreground">
        Choose a password to finish. You sign in with your name and this password.
      </p>
      <form class="flex w-full max-w-sm flex-col gap-4 text-left" @submit.prevent="join">
        <!-- For password managers, so they save the name with it. -->
        <input type="text" name="username" autocomplete="username" :value="name" readonly hidden />
        <Field>
          <FieldLabel for="join-password" class="-mb-2 min-h-11">Password</FieldLabel>
          <div class="flex gap-2">
            <Input
              id="join-password"
              v-model="password"
              :type="visible ? 'text' : 'password'"
              autocomplete="new-password"
              autocapitalize="off"
              spellcheck="false"
              minlength="10"
              maxlength="200"
              required
              class="h-11"
            />
            <Button
              type="button"
              variant="outline"
              class="h-11"
              :aria-pressed="visible"
              @click="visible = !visible"
            >
              {{ visible ? 'Hide' : 'Show' }}
            </Button>
          </div>
          <FieldDescription>
            At least 10 characters. A few words you will remember work well.
          </FieldDescription>
        </Field>
        <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
        <Button type="submit" size="lg" class="h-11" :disabled="sending || !longEnough">
          <Spinner v-if="sending" data-icon="inline-start" />
          Join
        </Button>
      </form>
    </template>

    <template v-else-if="step === 'done'">
      <h1 class="text-[22px] font-bold">You're in, {{ name }}</h1>
      <InstallTip />
      <Button size="lg" class="h-11 w-full max-w-sm" @click="router.replace('/films')">
        Open ArrHub
      </Button>
    </template>

    <template v-else-if="step === 'invalid'">
      <h1 class="text-[22px] font-bold">This invite doesn't work</h1>
      <p class="max-w-sm text-muted-foreground">
        It was used already, or its time ran out. Ask for a new one. If you joined before, sign in
        with your name and password.
      </p>
      <Button variant="outline" class="h-11" @click="router.replace({ name: 'sign-in' })">
        Sign in
      </Button>
    </template>

    <template v-else>
      <h1 class="text-[22px] font-bold">Your invite didn't open</h1>
      <p role="alert" class="max-w-sm text-muted-foreground">{{ failure }}</p>
      <Button variant="outline" class="h-11" @click="read">Try again</Button>
    </template>
  </main>
</template>
