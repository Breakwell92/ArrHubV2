<script setup lang="ts">
import type { CheckResult } from '@arrhub/contracts';
import { PlugZapIcon, SaveIcon } from '@lucide/vue';
import { computed, ref, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import LoadState from '../_shared/LoadState.vue';
import { mediaTypeNames, settingsMediaTypes } from '../_shared/media-types';
import { fieldErrors, problemMessage } from '../_shared/problem';
import SecretField from '../_shared/SecretField.vue';
import ToggleSwitch from '../_shared/SettingsSwitch.vue';
import { useDownloadClientStore } from './download-client-store';
import { categoryPrefix, type DownloadClientForm, formProblems, toChanges, toForm } from './form';
import SeedingCard from './SeedingCard.vue';

const store = useDownloadClientStore();
store.keepFresh();

const form = ref<DownloadClientForm>();
// A new answer from the server starts the form again, as it is what is saved now.
watch(
  () => store.data,
  (config) => {
    if (config) form.value = toForm(config);
  },
  { immediate: true },
);

// Shown once someone tries to save, or for a field they have changed. A category the server
// would refuse is shown at once, as it can come from an older setup.
const touched = ref(new Set<string>());
const attempted = shallowRef(false);
const serverProblems = shallowRef<Record<string, string>>({});
const problems = computed(() => (form.value ? formProblems(form.value) : {}));
const problemFor = (field: string) =>
  serverProblems.value[field] ??
  (attempted.value || touched.value.has(field) || field.startsWith('categories.')
    ? problems.value[field]
    : undefined);
const touch = (field: string) => {
  touched.value.add(field);
  serverProblems.value = Object.fromEntries(
    Object.entries(serverProblems.value).filter(([name]) => name !== field),
  );
};

const changes = computed(() => (form.value && store.data ? toChanges(form.value, store.data) : {}));
const changed = computed(() => Object.keys(changes.value).length > 0);

const saving = shallowRef(false);
const testing = shallowRef(false);
const failure = shallowRef<string>();
const savedMessage = shallowRef<string>();
const checkResult = shallowRef<CheckResult>();

const save = async () => {
  attempted.value = true;
  savedMessage.value = undefined;
  if (Object.keys(problems.value).length > 0 || !changed.value) return;
  saving.value = true;
  failure.value = undefined;
  try {
    store.set(await api.downloadClient.update({ body: changes.value }));
    touched.value = new Set();
    attempted.value = false;
    savedMessage.value = 'Saved.';
  } catch (reason) {
    serverProblems.value = fieldErrors(reason);
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

/** Tests what is in the form, saved or not. */
const test = async () => {
  testing.value = true;
  checkResult.value = undefined;
  failure.value = undefined;
  try {
    checkResult.value = await api.downloadClient.test({ body: changes.value });
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    testing.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <div class="flex flex-col gap-4">
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <Card v-if="form && store.data">
        <CardHeader>
          <CardTitle><h2>Download client</h2></CardTitle>
          <CardDescription>
            The qBittorrent that ArrHub sends downloads to. Changes take effect when you save.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form class="flex flex-col gap-6" novalidate @submit.prevent="save">
            <FieldGroup class="gap-5">
              <Field :data-invalid="!!problemFor('baseUrl') || undefined">
                <FieldLabel for="qbit-url">Address</FieldLabel>
                <Input
                  id="qbit-url"
                  v-model="form.baseUrl"
                  type="url"
                  inputmode="url"
                  spellcheck="false"
                  placeholder="http://192.168.1.10:8080"
                  :aria-invalid="!!problemFor('baseUrl') || undefined"
                  :class="inputClass"
                  @blur="touch('baseUrl')"
                />
                <FieldError v-if="problemFor('baseUrl')">{{ problemFor('baseUrl') }}</FieldError>
                <FieldDescription v-else>The address of qBittorrent's web UI.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel for="qbit-user">Username</FieldLabel>
                <Input
                  id="qbit-user"
                  v-model="form.username"
                  autocomplete="off"
                  spellcheck="false"
                  :class="inputClass"
                />
              </Field>
              <SecretField
                id="qbit-password"
                v-model="form.password"
                label="Password"
                :saved="store.data.hasPassword"
                removable
              />
              <Field :data-invalid="!!problemFor('vpnInterface') || undefined">
                <FieldLabel for="qbit-vpn">VPN interface</FieldLabel>
                <Input
                  id="qbit-vpn"
                  v-model="form.vpnInterface"
                  spellcheck="false"
                  placeholder="wg0"
                  :class="inputClass"
                />
                <FieldError v-if="problemFor('vpnInterface')">
                  {{ problemFor('vpnInterface') }}
                </FieldError>
                <FieldDescription v-else>
                  When set, nothing is grabbed unless qBittorrent is bound to this interface and it
                  is up. Leave it empty to grab without a VPN.
                </FieldDescription>
              </Field>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel for="qbit-container">qBittorrent runs in a container</FieldLabel>
                  <FieldDescription>
                    Turn on when qBittorrent runs behind a VPN container, such as gluetun. Its VPN
                    interface isn't on this machine, so ArrHub trusts qBittorrent's own list of
                    interfaces instead of looking for it here.
                  </FieldDescription>
                </FieldContent>
                <ToggleSwitch id="qbit-container" v-model="form.inContainer" />
              </Field>
            </FieldGroup>

            <FieldSet>
              <FieldLegend>Categories</FieldLegend>
              <FieldDescription>
                ArrHub files each download under a category of its own. They must start with
                <code class="font-semibold">{{ categoryPrefix }}</code>, so the categories that
                Radarr and Sonarr use are never touched.
              </FieldDescription>
              <FieldGroup class="gap-4">
                <Field
                  v-for="mediaType in settingsMediaTypes"
                  :key="mediaType"
                  :data-invalid="!!problemFor(`categories.${mediaType}`) || undefined"
                >
                  <FieldLabel :for="`qbit-category-${mediaType}`">
                    {{ mediaTypeNames[mediaType] }}
                  </FieldLabel>
                  <Input
                    :id="`qbit-category-${mediaType}`"
                    v-model="form.categories[mediaType]"
                    spellcheck="false"
                    :placeholder="`${categoryPrefix}${mediaType}`"
                    :aria-invalid="!!problemFor(`categories.${mediaType}`) || undefined"
                    :class="inputClass"
                    @input="touch(`categories.${mediaType}`)"
                  />
                  <FieldError v-if="problemFor(`categories.${mediaType}`)">
                    {{ problemFor(`categories.${mediaType}`) }}
                  </FieldError>
                </Field>
              </FieldGroup>
            </FieldSet>

            <CheckResultAlert v-if="checkResult" :result="checkResult" />
            <Alert v-if="failure" variant="destructive" role="alert">
              <AlertDescription>{{ failure }}</AlertDescription>
            </Alert>

            <div class="flex flex-wrap items-center gap-2">
              <Button type="submit" :class="inputClass" :disabled="saving || !changed">
                <Spinner v-if="saving" data-icon="inline-start" />
                <SaveIcon v-else data-icon="inline-start" />
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                :class="inputClass"
                :disabled="testing || !!problems['baseUrl']"
                @click="test"
              >
                <Spinner v-if="testing" data-icon="inline-start" />
                <PlugZapIcon v-else data-icon="inline-start" />
                Test connection and VPN
              </Button>
              <p role="status" class="text-sm text-muted-foreground" data-testid="save-status">
                {{ savedMessage ?? (changed ? 'Not saved yet' : '') }}
              </p>
            </div>
          </form>
        </CardContent>
      </Card>
    </LoadState>
    <SeedingCard />
  </div>
</template>
