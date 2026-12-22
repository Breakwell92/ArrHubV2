<script setup lang="ts">
import { SaveIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useGeneralSettingsStore } from '@/features/settings/_shared/general-settings-store';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { isWebAddress, problemMessage } from '@/features/settings/_shared/problem';
import { openAt, rememberAddresses } from './connection';

/** The server's home and Tailscale addresses, from the general settings. */
const settings = useGeneralSettingsStore();
settings.keepFresh();

const lan = shallowRef('');
const tailscale = shallowRef('');
const family = shallowRef('');
watch(
  () => settings.data?.addresses,
  (saved) => {
    lan.value = saved?.lan ?? '';
    tailscale.value = saved?.tailscale ?? '';
    family.value = saved?.family ?? '';
  },
  { immediate: true },
);

const problemOf = (value: string, example: string) =>
  value.trim() === '' || isWebAddress(value.trim())
    ? undefined
    : `Give an http or https address, such as ${example}.`;
const lanProblem = computed(() => problemOf(lan.value, 'http://192.168.1.10:4848'));
const tailscaleProblem = computed(() =>
  problemOf(tailscale.value, 'https://media.your-tailnet.ts.net'),
);
const familyProblem = computed(() => {
  const value = family.value.trim();
  // It goes in invites that open on the internet, where only https is safe.
  return value === '' || (isWebAddress(value) && value.startsWith('https://'))
    ? undefined
    : 'Give an https address, such as https://arrhub.example.com.';
});
const changed = computed(() => {
  const saved = settings.data?.addresses;
  return (
    saved !== undefined &&
    (lan.value.trim() !== (saved.lan ?? '') ||
      tailscale.value.trim() !== (saved.tailscale ?? '') ||
      family.value.trim() !== (saved.family ?? ''))
  );
});

const here = computed(() => {
  if (openAt.value === 'lan') return 'This page is open at the home address.';
  if (openAt.value === 'tailscale') return 'This page is open at the Tailscale address.';
  return "This page is open at another address, so it won't switch.";
});

const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');
const orNull = (value: string) => (value.trim() === '' ? null : value.trim());
const save = async () => {
  if (lanProblem.value || tailscaleProblem.value || familyProblem.value || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    const saved = await settings.update({
      addresses: {
        lan: orNull(lan.value),
        tailscale: orNull(tailscale.value),
        family: orNull(family.value),
      },
    });
    rememberAddresses(saved.addresses);
    status.value = 'Saved.';
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Remote access</h2></CardTitle>
      <CardDescription>
        Opened at the home address, ArrHub moves to the Tailscale address when home stops answering,
        on the same screen. Opened at the Tailscale address, it stays there, which also works at
        home.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="settings.state" :error="settings.error" @retry="settings.refresh">
        <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
          <Field :data-invalid="!!lanProblem || undefined">
            <FieldLabel for="address-lan">Home address</FieldLabel>
            <Input
              id="address-lan"
              v-model="lan"
              type="url"
              inputmode="url"
              spellcheck="false"
              placeholder="http://192.168.1.10:4848"
              class="h-11 md:h-9"
              :aria-invalid="!!lanProblem || undefined"
            />
            <FieldError v-if="lanProblem">{{ lanProblem }}</FieldError>
            <FieldDescription v-else>The server's address on your home network.</FieldDescription>
          </Field>
          <Field :data-invalid="!!tailscaleProblem || undefined">
            <FieldLabel for="address-tailscale">Tailscale address</FieldLabel>
            <Input
              id="address-tailscale"
              v-model="tailscale"
              type="url"
              inputmode="url"
              spellcheck="false"
              placeholder="https://media.your-tailnet.ts.net"
              class="h-11 md:h-9"
              :aria-invalid="!!tailscaleProblem || undefined"
            />
            <FieldError v-if="tailscaleProblem">{{ tailscaleProblem }}</FieldError>
            <FieldDescription v-else>
              The https address from <code>tailscale serve</code>. Install the app from this one:
              only https can install it and keep it working offline.
            </FieldDescription>
          </Field>
          <Field :data-invalid="!!familyProblem || undefined">
            <FieldLabel for="address-family">Family address</FieldLabel>
            <Input
              id="address-family"
              v-model="family"
              type="url"
              inputmode="url"
              spellcheck="false"
              placeholder="https://arrhub.example.com"
              class="h-11 md:h-9"
              :aria-invalid="!!familyProblem || undefined"
            />
            <FieldError v-if="familyProblem">{{ familyProblem }}</FieldError>
            <FieldDescription v-else>
              The public address of the family entrance. Invites point here. Leave it empty until
              the entrance is set up.
            </FieldDescription>
          </Field>
          <Alert v-if="failure" variant="destructive" role="alert">
            <AlertDescription>{{ failure }}</AlertDescription>
          </Alert>
          <div class="flex items-center gap-3">
            <Button
              type="submit"
              variant="outline"
              class="h-11 md:h-9"
              :disabled="
                saving || !changed || !!lanProblem || !!tailscaleProblem || !!familyProblem
              "
            >
              <Spinner v-if="saving" data-icon="inline-start" />
              <SaveIcon v-else data-icon="inline-start" />
              Save addresses
            </Button>
            <p role="status" class="text-sm text-muted-foreground">{{ changed ? '' : status }}</p>
          </div>
          <p class="text-sm text-muted-foreground" data-open-at>{{ here }}</p>
        </form>
      </LoadState>
    </CardContent>
  </Card>
</template>
