<script setup lang="ts">
import type { CheckResult, IndexerDefinition, IndexerEntry } from '@arrhub/contracts';
import { PlugZapIcon, SaveIcon } from '@lucide/vue';
import { computed, ref, shallowRef } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import ToggleSwitch from '../_shared/SettingsSwitch.vue';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { fieldErrors, problemMessage } from '../_shared/problem';
import SecretField from '../_shared/SecretField.vue';
import {
  chooseSource,
  indexerProblems,
  toCreateBody,
  toIndexerForm,
  toUpdateBody,
  torznab,
} from './indexer-form';

/** Adds an indexer, or changes `indexer`. Either can be tested before saving. */
const props = defineProps<{
  indexer?: IndexerEntry;
  definitions: IndexerDefinition[];
  nextPriority: number;
  flareSolverrSet: boolean;
}>();
const emit = defineEmits<{ saved: [indexer: IndexerEntry]; cancel: [] }>();

const form = ref(toIndexerForm(props.indexer, props.nextPriority));
const idFor = (field: string) => `indexer-${props.indexer?.id ?? 'new'}-${field}`;
const isTorznab = computed(() => form.value.source === torznab);

const attempted = shallowRef(false);
const serverProblems = shallowRef<Record<string, string>>({});
const problems = computed(() => indexerProblems(form.value));
const problemFor = (field: string) =>
  serverProblems.value[field] ?? (attempted.value ? problems.value[field] : undefined);

const saving = shallowRef(false);
const testing = shallowRef(false);
const failure = shallowRef<string>();
const checkResult = shallowRef<CheckResult>();

const save = async () => {
  attempted.value = true;
  if (Object.keys(problems.value).length > 0) return;
  saving.value = true;
  failure.value = undefined;
  try {
    const saved = props.indexer
      ? await api.indexers.update({
          params: { indexerId: props.indexer.id },
          body: toUpdateBody(form.value, props.indexer),
        })
      : await api.indexers.create({ body: toCreateBody(form.value) });
    emit('saved', saved);
  } catch (reason) {
    serverProblems.value = fieldErrors(reason);
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

const test = async () => {
  attempted.value = true;
  if (Object.keys(problems.value).length > 0) return;
  testing.value = true;
  checkResult.value = undefined;
  failure.value = undefined;
  try {
    checkResult.value = props.indexer
      ? await api.indexers.test({
          params: { indexerId: props.indexer.id },
          body: toUpdateBody(form.value, props.indexer),
        })
      : await api.indexers.testNew({ body: toCreateBody(form.value) });
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    testing.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
    <FieldGroup class="gap-4">
      <Field v-if="!indexer">
        <FieldLabel :for="idFor('source')">Indexer</FieldLabel>
        <NativeSelect
          :id="idFor('source')"
          :model-value="form.source"
          class="w-full [&_select]:h-11 md:[&_select]:h-9"
          @update:model-value="form = chooseSource(form, String($event), definitions)"
        >
          <NativeSelectOption :value="torznab">Torznab address, such as Jackett</NativeSelectOption>
          <NativeSelectOption
            v-for="definition in definitions"
            :key="definition.id"
            :value="definition.id"
          >
            {{ definition.name }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field :data-invalid="!!problemFor('name') || undefined">
        <FieldLabel :for="idFor('name')">Name</FieldLabel>
        <Input
          :id="idFor('name')"
          v-model="form.name"
          :class="inputClass"
          :aria-invalid="!!problemFor('name') || undefined"
        />
        <FieldError v-if="problemFor('name')">{{ problemFor('name') }}</FieldError>
      </Field>
      <Field :data-invalid="!!problemFor('baseUrl') || undefined">
        <FieldLabel :for="idFor('url')">{{ isTorznab ? 'Torznab address' : 'Address' }}</FieldLabel>
        <Input
          :id="idFor('url')"
          v-model="form.baseUrl"
          type="url"
          inputmode="url"
          spellcheck="false"
          :class="inputClass"
          :aria-invalid="!!problemFor('baseUrl') || undefined"
        />
        <FieldError v-if="problemFor('baseUrl')">{{ problemFor('baseUrl') }}</FieldError>
      </Field>
      <SecretField
        :id="idFor('key')"
        v-model="form.apiKey"
        label="API key"
        :saved="indexer?.hasApiKey ?? false"
        removable
        :description="
          isTorznab ? 'From the indexer or from Jackett.' : 'Only if this indexer needs one.'
        "
      />
      <div class="grid grid-cols-2 gap-3">
        <Field :data-invalid="!!problemFor('priority') || undefined">
          <FieldLabel :for="idFor('priority')">Priority</FieldLabel>
          <Input
            :id="idFor('priority')"
            v-model="form.priority"
            inputmode="numeric"
            :class="inputClass"
            :aria-invalid="!!problemFor('priority') || undefined"
          />
          <FieldError v-if="problemFor('priority')">{{ problemFor('priority') }}</FieldError>
          <FieldDescription v-else>1 is tried first.</FieldDescription>
        </Field>
        <Field :data-invalid="!!problemFor('minSeeders') || undefined">
          <FieldLabel :for="idFor('seeders')">Fewest seeders</FieldLabel>
          <Input
            :id="idFor('seeders')"
            v-model="form.minSeeders"
            inputmode="numeric"
            :class="inputClass"
            :aria-invalid="!!problemFor('minSeeders') || undefined"
          />
          <FieldError v-if="problemFor('minSeeders')">{{ problemFor('minSeeders') }}</FieldError>
        </Field>
      </div>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel :for="idFor('flaresolverr')">Use FlareSolverr</FieldLabel>
          <FieldDescription>
            For a site behind a Cloudflare challenge.
            <template v-if="!flareSolverrSet">Set its address below first.</template>
          </FieldDescription>
        </FieldContent>
        <ToggleSwitch :id="idFor('flaresolverr')" v-model="form.useFlareSolverr" />
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel :for="idFor('enabled')">Enabled</FieldLabel>
          <FieldDescription>Searched when ArrHub looks for a release.</FieldDescription>
        </FieldContent>
        <ToggleSwitch :id="idFor('enabled')" v-model="form.enabled" />
      </Field>
    </FieldGroup>

    <CheckResultAlert v-if="checkResult" :result="checkResult" />
    <Alert v-if="failure" variant="destructive" role="alert">
      <AlertDescription>{{ failure }}</AlertDescription>
    </Alert>

    <div class="flex flex-wrap gap-2">
      <Button type="submit" :class="inputClass" :disabled="saving">
        <Spinner v-if="saving" data-icon="inline-start" />
        <SaveIcon v-else data-icon="inline-start" />
        {{ indexer ? 'Save' : 'Add indexer' }}
      </Button>
      <Button type="button" variant="outline" :class="inputClass" :disabled="testing" @click="test">
        <Spinner v-if="testing" data-icon="inline-start" />
        <PlugZapIcon v-else data-icon="inline-start" />
        Test
      </Button>
      <Button type="button" variant="ghost" :class="inputClass" @click="emit('cancel')">
        Cancel
      </Button>
    </div>
  </form>
</template>
