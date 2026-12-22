<script setup lang="ts">
import {
  type FeedbackConfig,
  feedbackDetailsMaxLength,
  type FeedbackKind,
  type FeedbackTicket,
  feedbackTitleMaxLength,
} from '@arrhub/contracts';
import {
  BugIcon,
  CircleCheckIcon,
  LightbulbIcon,
  MessageSquareWarningIcon,
  SendIcon,
} from '@lucide/vue';
import { computed, onMounted, shallowRef } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { problemMessage } from '@/features/settings/_shared/problem';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { isAdmin } from '@/stores/session';
import { cameFrom } from './came-from';

/** A bug report or feature request, which the server files as a Linear ticket. */
const page = cameFrom(useRouter());

const config = shallowRef<FeedbackConfig>();
const loadError = shallowRef<unknown>();
const load = async () => {
  // Only admins may read where reports go. For anyone else, sending says if it isn't set up.
  if (!isAdmin.value) return;
  loadError.value = undefined;
  try {
    config.value = await api.feedback.getConfig();
  } catch (reason) {
    loadError.value = reason;
  }
};
onMounted(load);
const loadState = computed(() =>
  config.value || !isAdmin.value ? 'ready' : loadError.value === undefined ? 'loading' : 'error',
);
const ready = computed(
  () => !isAdmin.value || (config.value?.hasApiKey === true && config.value.project),
);

const kinds = [
  { value: 'bug', label: 'Bug', icon: BugIcon },
  { value: 'feature', label: 'Feature request', icon: LightbulbIcon },
] as const;
const kind = shallowRef<FeedbackKind>('bug');
// Pressing the chosen one again would leave none.
const chooseKind = (value: unknown) => {
  const chosen = kinds.find((one) => one.value === value);
  if (chosen) kind.value = chosen.value;
};

const title = shallowRef('');
const details = shallowRef('');
const attempted = shallowRef(false);
const sending = shallowRef(false);
const failure = shallowRef<string>();
const ticket = shallowRef<FeedbackTicket>();
const titleMissing = computed(() => attempted.value && title.value.trim() === '');

const send = async () => {
  attempted.value = true;
  if (title.value.trim() === '' || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    ticket.value = await api.feedback.send({
      body: {
        kind: kind.value,
        title: title.value,
        details: details.value,
        ...(page !== undefined && { page }),
        browser: navigator.userAgent.slice(0, 400),
      },
    });
    title.value = '';
    details.value = '';
    attempted.value = false;
  } catch (reason) {
    // What was typed stays, to send again.
    failure.value = problemMessage(reason);
  } finally {
    sending.value = false;
  }
};
</script>

<template>
  <ScreenPage title="Feedback">
    <LoadState :state="loadState" :error="loadError" @retry="load">
      <Empty v-if="!ready" data-testid="not-set-up">
        <EmptyHeader>
          <EmptyMedia variant="icon"><MessageSquareWarningIcon /></EmptyMedia>
          <EmptyTitle>Connect Linear first</EmptyTitle>
          <EmptyDescription>
            Bug reports and feature requests are filed as Linear tickets, so ArrHub needs an API key
            and a project.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button as-child class="h-11 md:h-9">
            <RouterLink to="/settings/feedback">Set up Linear</RouterLink>
          </Button>
        </EmptyContent>
      </Empty>

      <Card v-else-if="ticket" class="max-w-2xl" data-testid="sent">
        <CardContent class="flex flex-col items-start gap-4">
          <p class="flex items-center gap-2" role="status">
            <CircleCheckIcon class="size-5 shrink-0 text-brand" aria-hidden="true" />
            <span v-if="!ticket.url">Sent. Thank you!</span>
            <span v-else>
              Sent as
              <a
                :href="ticket.url"
                target="_blank"
                rel="noreferrer"
                class="font-medium text-brand underline underline-offset-4"
                >{{ ticket.identifier }}</a>.
            </span>
          </p>
          <Button variant="outline" class="h-11 md:h-9" @click="ticket = undefined">
            Send another
          </Button>
        </CardContent>
      </Card>

      <Card v-else class="max-w-2xl">
        <CardContent>
          <form @submit.prevent="send">
            <FieldGroup>
              <Field>
                <FieldLabel id="feedback-kind">What is it?</FieldLabel>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  :spacing="2"
                  :model-value="kind"
                  aria-labelledby="feedback-kind"
                  @update:model-value="chooseKind"
                >
                  <ToggleGroupItem
                    v-for="{ value, label, icon } in kinds"
                    :key="value"
                    :value
                    class="px-3 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand"
                  >
                    <component :is="icon" data-icon="inline-start" />
                    {{ label }}
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
              <Field :data-invalid="titleMissing || undefined">
                <FieldLabel for="feedback-title">Title</FieldLabel>
                <Input
                  id="feedback-title"
                  v-model="title"
                  class="h-11 md:h-9"
                  autocomplete="off"
                  :maxlength="feedbackTitleMaxLength"
                  :aria-invalid="titleMissing || undefined"
                  :placeholder="
                    kind === 'bug' ? 'What goes wrong, in a few words' : 'What you would like'
                  "
                />
                <FieldError v-if="titleMissing">Give it a title.</FieldError>
              </Field>
              <Field>
                <FieldLabel for="feedback-details">Details</FieldLabel>
                <textarea
                  id="feedback-details"
                  v-model="details"
                  rows="6"
                  :maxlength="feedbackDetailsMaxLength"
                  :placeholder="
                    kind === 'bug'
                      ? 'What you did, what happened, and what you expected'
                      : 'What it should do, and when you would use it'
                  "
                  class="field-sizing-content max-h-96 min-h-36 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2.5 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
                />
                <FieldDescription>
                  ArrHub adds its version, your browser<template v-if="page">
                    and the page you came from ({{ page }})</template
                  >.
                </FieldDescription>
              </Field>
              <Alert v-if="failure" variant="destructive">
                <AlertTitle>It wasn't sent</AlertTitle>
                <AlertDescription>{{ failure }}</AlertDescription>
              </Alert>
              <Button type="submit" class="h-11 self-start md:h-9" :disabled="sending">
                <Spinner v-if="sending" />
                <SendIcon v-else />
                Send
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </LoadState>
  </ScreenPage>
</template>
