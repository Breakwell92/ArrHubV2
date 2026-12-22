<script setup lang="ts">
import { LogOutIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import { api, signedIn } from '@/api';
import { clearDeviceToken, getDeviceToken } from '@/api/device-token';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { clearSession, isAdmin, session } from '@/stores/session';
import { roles } from '../members/roles';
import { problemMessage } from '../settings/_shared/problem';

/** Who is signed in on this device, and a way out. */
const router = useRouter();
const member = computed(() => session.value?.member);
const withToken = getDeviceToken() !== undefined;

const leaving = shallowRef(false);
const failure = shallowRef<string>();
const signOut = async () => {
  leaving.value = true;
  failure.value = undefined;
  try {
    // First, as only the server can take back its cookie.
    if (member.value) await api.session.signOut();
    signedIn();
    clearDeviceToken();
    clearSession();
    await router.replace({ name: 'sign-in' });
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    leaving.value = false;
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>
        <h2>{{ member?.name ?? 'Account' }}</h2>
      </CardTitle>
      <CardDescription>
        <template v-if="member?.role === 'admin' && !isAdmin">
          You are an admin. Admin settings are only open at home or on Tailscale, not at this
          address.
        </template>
        <template v-else-if="member">{{ roles[member.role].explanation }}</template>
        <template v-else-if="withToken">Signed in with the admin token.</template>
        <template v-else>
          Nobody is signed in here. At this address, the server treats everyone as its admin.
        </template>
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col items-start gap-3">
      <Button
        v-if="member || withToken"
        variant="outline"
        class="h-11 md:h-9"
        :disabled="leaving"
        @click="signOut"
      >
        <Spinner v-if="leaving" data-icon="inline-start" />
        <LogOutIcon v-else data-icon="inline-start" />
        Sign out
      </Button>
      <Button
        v-else
        variant="outline"
        class="h-11 md:h-9"
        @click="router.push({ name: 'sign-in' })"
      >
        Sign in as someone
      </Button>
      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
    </CardContent>
  </Card>
</template>
