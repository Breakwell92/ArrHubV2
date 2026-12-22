<script setup lang="ts">
import type { CheckResult, PushAlert } from '@arrhub/contracts';
import { BellIcon, BellOffIcon, SendIcon } from '@lucide/vue';
import { onMounted, shallowRef } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { isAdmin } from '@/stores/session';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { problemMessage } from '../_shared/problem';
import SettingsSwitch from '../_shared/SettingsSwitch.vue';
import {
  choosePushAlerts,
  PushError,
  pushSupport,
  refreshPush,
  testPush,
  turnOffPush,
  turnOnPush,
} from './push';

const support = pushSupport();
const unsupportedTexts = {
  https:
    'Notifications need a secure address. Open ArrHub at its https address, such as the Tailscale one, and turn them on there.',
  'home-screen':
    'On an iPhone or iPad, add ArrHub to the home screen first: press Share, then Add to Home Screen. Open it from there and come back here.',
  unsupported: "This browser can't get notifications.",
};
const allChoices: {
  alert: PushAlert;
  label: string;
  description: string;
  adminOnly?: boolean;
}[] = [
  {
    alert: 'download_finished',
    label: 'Download finished',
    description: isAdmin.value
      ? 'Something you wanted is in your library.'
      : 'Something you asked for is ready.',
  },
  {
    alert: 'request',
    label: 'Requests',
    description: isAdmin.value
      ? 'A member asks for a title.'
      : 'A title you asked for was approved or declined.',
  },
  {
    alert: 'needs_attention',
    adminOnly: true,
    label: 'Needs attention',
    description: "ArrHub needs a choice from you, or a download couldn't be added.",
  },
];
const choices = allChoices.filter(({ adminOnly }) => !adminOnly || isAdmin.value);

/** The alerts that are on. Undefined while notifications are off. */
const alerts = shallowRef<PushAlert[]>();
type Work = 'load' | 'on' | 'off' | 'choose' | 'test';
const busy = shallowRef<Work>();
const failure = shallowRef<string>();
const tested = shallowRef<CheckResult>();

const run = async (work: Work, action: () => Promise<void>) => {
  busy.value = work;
  failure.value = undefined;
  tested.value = undefined;
  try {
    await action();
  } catch (reason) {
    failure.value = reason instanceof PushError ? reason.message : problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};

const load = () =>
  run('load', async () => {
    alerts.value = await refreshPush();
  });
const turnOn = () =>
  run('on', async () => {
    alerts.value = await turnOnPush();
  });
const turnOff = () =>
  run('off', async () => {
    await turnOffPush();
    alerts.value = undefined;
  });
const choose = (alert: PushAlert, on: boolean) => {
  const before = alerts.value ?? [];
  const next = [...before.filter((one) => one !== alert), ...(on ? [alert] : [])];
  // Shown at once, and put back if the server doesn't take it.
  alerts.value = next;
  return run('choose', async () => {
    try {
      alerts.value = await choosePushAlerts(next);
    } catch (reason) {
      alerts.value = before;
      throw reason;
    }
  });
};
const test = () =>
  run('test', async () => {
    const result = await testPush();
    tested.value = result.ok
      ? { ok: true, message: 'Sent. It should arrive in a moment.' }
      : result;
  });

onMounted(() => {
  if (support === 'ready') void load();
});
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Notifications</h2></CardTitle>
      <CardDescription>
        Get alerts on this device, even when ArrHub is closed. Turn them on separately on each phone
        or computer.
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-5">
      <Alert v-if="support !== 'ready'" data-testid="unsupported">
        <AlertDescription>{{ unsupportedTexts[support] }}</AlertDescription>
      </Alert>
      <Spinner v-else-if="busy === 'load'" />
      <Button
        v-else-if="!alerts"
        class="h-11 w-fit md:h-9"
        :disabled="busy !== undefined"
        data-action="turn-on"
        @click="turnOn"
      >
        <Spinner v-if="busy === 'on'" />
        <BellIcon v-else />
        Turn on notifications
      </Button>
      <template v-else>
        <FieldGroup class="gap-5">
          <Field
            v-for="{ alert, label, description } in choices"
            :key="alert"
            orientation="horizontal"
          >
            <FieldContent>
              <FieldLabel :for="`alert-${alert}`">{{ label }}</FieldLabel>
              <FieldDescription>{{ description }}</FieldDescription>
            </FieldContent>
            <SettingsSwitch
              :id="`alert-${alert}`"
              :model-value="alerts.includes(alert)"
              :disabled="busy !== undefined"
              @update:model-value="choose(alert, $event)"
            />
          </Field>
        </FieldGroup>
        <div class="flex flex-wrap gap-2">
          <Button
            variant="outline"
            class="h-11 md:h-9"
            :disabled="busy !== undefined"
            data-action="test"
            @click="test"
          >
            <Spinner v-if="busy === 'test'" />
            <SendIcon v-else />
            Send a test
          </Button>
          <Button
            variant="outline"
            class="h-11 md:h-9"
            :disabled="busy !== undefined"
            data-action="turn-off"
            @click="turnOff"
          >
            <Spinner v-if="busy === 'off'" />
            <BellOffIcon v-else />
            Turn off
          </Button>
        </div>
        <CheckResultAlert v-if="tested" :result="tested" />
      </template>
      <p v-if="failure" class="text-destructive text-sm" role="alert">{{ failure }}</p>
    </CardContent>
  </Card>
</template>
