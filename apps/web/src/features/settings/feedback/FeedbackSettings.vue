<script setup lang="ts">
import type {
  FeedbackConfig,
  FeedbackProject,
  FeedbackTestResult,
  UpdateFeedbackConfig,
} from '@arrhub/contracts';
import { PlugZapIcon, SaveIcon } from '@lucide/vue';
import { computed, onMounted, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { problemMessage } from '../_shared/problem';
import SecretField from '../_shared/SecretField.vue';

const saved = shallowRef<FeedbackConfig>();
// Undefined keeps the saved key, a string replaces it, null removes it.
const apiKey = shallowRef<string | null | undefined>();
const projectId = shallowRef('');
const failure = shallowRef<string>();
const busy = shallowRef<'save' | 'test'>();
const tested = shallowRef<FeedbackTestResult>();
watch(apiKey, () => {
  tested.value = undefined;
});

const show = (config: FeedbackConfig) => {
  saved.value = config;
  projectId.value = config.project?.id ?? '';
  apiKey.value = undefined;
};
onMounted(async () => {
  try {
    show(await api.feedback.getConfig());
  } catch (reason) {
    failure.value = problemMessage(reason);
  }
});

/** The projects Linear listed, or the saved one until it is asked. */
const projects = computed((): FeedbackProject[] => {
  const listed = tested.value?.projects ?? [];
  const current = saved.value?.project;
  return current && !listed.some(({ id }) => id === current.id) ? [current, ...listed] : listed;
});
const changes = computed((): UpdateFeedbackConfig => {
  const project = projects.value.find(({ id }) => id === projectId.value);
  return {
    // An empty new key is one that wasn't typed yet.
    ...(apiKey.value !== undefined && apiKey.value !== '' && { apiKey: apiKey.value }),
    ...(project && project.id !== saved.value?.project?.id && { project }),
  };
});

const run = async (kind: 'save' | 'test') => {
  busy.value = kind;
  failure.value = undefined;
  try {
    if (kind === 'test') tested.value = await api.feedback.test({ body: changes.value });
    else show(await api.feedback.updateConfig({ body: changes.value }));
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    busy.value = undefined;
  }
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Feedback</h2></CardTitle>
      <CardDescription>
        Bug reports and feature requests sent from ArrHub become tickets in a Linear project.
      </CardDescription>
    </CardHeader>
    <CardContent v-if="saved" class="flex flex-col gap-5">
      <FieldGroup>
        <SecretField
          id="feedback-key"
          v-model="apiKey"
          label="Linear API key"
          :saved="saved.hasApiKey"
          removable
          description="Make one in Linear under Settings, Security & access. It stays on this server."
        />
        <Field>
          <FieldLabel for="feedback-project">Project</FieldLabel>
          <NativeSelect
            id="feedback-project"
            v-model="projectId"
            class="h-11 md:h-9"
            :disabled="projects.length === 0"
          >
            <NativeSelectOption value="" disabled>Choose a project</NativeSelectOption>
            <NativeSelectOption v-for="{ id, name } in projects" :key="id" :value="id">
              {{ name }}
            </NativeSelectOption>
          </NativeSelect>
          <FieldDescription>Test the key to list your projects, then save.</FieldDescription>
        </Field>
      </FieldGroup>
      <div class="flex flex-wrap gap-2">
        <Button
          class="h-11 md:h-9"
          :disabled="busy !== undefined"
          data-action="save"
          @click="run('save')"
        >
          <Spinner v-if="busy === 'save'" />
          <SaveIcon v-else />
          Save
        </Button>
        <Button
          variant="outline"
          class="h-11 md:h-9"
          :disabled="busy !== undefined"
          data-action="test"
          @click="run('test')"
        >
          <Spinner v-if="busy === 'test'" />
          <PlugZapIcon v-else />
          Test
        </Button>
      </div>
      <CheckResultAlert v-if="tested" :result="tested" />
    </CardContent>
    <CardContent v-if="failure">
      <p class="text-destructive text-sm" role="alert">{{ failure }}</p>
    </CardContent>
  </Card>
</template>
