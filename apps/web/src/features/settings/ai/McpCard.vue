<script setup lang="ts">
import { CheckIcon, CopyIcon, KeyRoundIcon, RefreshCwIcon } from '@lucide/vue';
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { copyText } from '@/features/player/vlc';
import LoadState from '../_shared/LoadState.vue';
import { problemMessage } from '../_shared/problem';
import SettingsSwitch from '../_shared/SettingsSwitch.vue';
import { useMcpStore } from './mcp-store';

/**
 * The MCP server that a local model uses to search and grab. Its token is shown once, right after
 * it is made, as only its hash is kept.
 */
const store = useMcpStore();
store.keepFresh();

/** The new token, until this page closes or it is put away. Never stored anywhere. */
const token = shallowRef<string>();
const confirming = shallowRef(false);
const rotating = shallowRef(false);
const failure = shallowRef<string>();

const rotate = async () => {
  rotating.value = true;
  failure.value = undefined;
  try {
    token.value = await store.rotateToken();
    confirming.value = false;
    copied.value = false;
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    rotating.value = false;
  }
};
/** A token in use is replaced only once that is confirmed, as the old one stops working. */
const askToRotate = () => {
  if (store.data?.hasToken) confirming.value = true;
  else void rotate();
};

const copied = shallowRef(false);
const tokenField = useTemplateRef<HTMLInputElement>('tokenField');
const copy = async () => {
  if (!token.value) return;
  if (await copyText(token.value)) {
    copied.value = true;
    return;
  }
  // No clipboard, such as over plain http: select it to copy by hand.
  await nextTick();
  tokenField.value?.focus();
  tokenField.value?.select();
};

const status = shallowRef('');
const saveHomeNetworkOnly = async (value: boolean) => {
  status.value = 'Saving…';
  try {
    await store.update({ homeNetworkOnly: value });
    status.value = value ? 'Saved: home network only.' : 'Saved: from anywhere it can reach.';
  } catch (reason) {
    status.value = problemMessage(reason);
  }
};
const homeNetworkOnly = computed({
  get: () => store.data?.homeNetworkOnly ?? true,
  set: (value: boolean) => {
    void saveHomeNetworkOnly(value);
  },
});

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>MCP server</h2></CardTitle>
      <CardDescription>
        A local model connects here to search, check the queue and grab, with this token.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
        <div v-if="store.data" class="flex flex-col gap-5">
          <div class="flex flex-col gap-3">
            <p class="flex items-center gap-2 text-sm" data-testid="mcp-token-state">
              <KeyRoundIcon
                class="size-4 shrink-0"
                :class="store.data.hasToken ? 'text-brand' : 'text-muted-foreground'"
                aria-hidden="true"
              />
              {{
                store.data.hasToken
                  ? 'A token is set. It is never shown again.'
                  : 'No token yet. Make one to connect a model.'
              }}
            </p>

            <Alert v-if="token" data-testid="mcp-new-token" class="border-brand/40">
              <AlertTitle>Your new token</AlertTitle>
              <AlertDescription class="flex flex-col gap-3">
                Copy it now. It is shown only this once, and the old one no longer works.
                <div class="flex w-full gap-2">
                  <input
                    ref="tokenField"
                    :value="token"
                    readonly
                    aria-label="New MCP token"
                    spellcheck="false"
                    class="h-11 min-w-0 flex-1 rounded-md border bg-transparent px-3 font-mono text-sm md:h-9"
                    @focus="($event.target as HTMLInputElement).select()"
                  />
                  <Button type="button" variant="outline" :class="inputClass" @click="copy">
                    <CheckIcon v-if="copied" data-icon="inline-start" />
                    <CopyIcon v-else data-icon="inline-start" />
                    {{ copied ? 'Copied' : 'Copy' }}
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  :class="[inputClass, 'self-start']"
                  @click="token = undefined"
                >
                  Done
                </Button>
              </AlertDescription>
            </Alert>

            <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
            <Button
              type="button"
              variant="outline"
              :class="[inputClass, 'self-start']"
              :disabled="rotating"
              @click="askToRotate"
            >
              <Spinner v-if="rotating" data-icon="inline-start" />
              <RefreshCwIcon v-else data-icon="inline-start" />
              {{ store.data.hasToken ? 'Rotate token' : 'Make a token' }}
            </Button>
          </div>

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel for="mcp-home-only">Home network only</FieldLabel>
              <FieldDescription>
                Answer only from your home network, not over Tailscale or from the internet.
              </FieldDescription>
            </FieldContent>
            <SettingsSwitch id="mcp-home-only" v-model="homeNetworkOnly" />
          </Field>
          <p role="status" class="text-sm text-muted-foreground" data-testid="mcp-status">
            {{ status }}
          </p>
        </div>
      </LoadState>
    </CardContent>

    <AlertDialog :open="confirming" @update:open="(open) => !rotating && (confirming = open)">
      <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
        <AlertDialogHeader>
          <AlertDialogTitle>Rotate the MCP token?</AlertDialogTitle>
          <AlertDialogDescription>
            The old token stops working at once, so a model using it must be given the new one.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="rotating">Cancel</AlertDialogCancel>
          <Button :disabled="rotating" @click="rotate">
            <Spinner v-if="rotating" data-icon="inline-start" />
            Rotate token
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Card>
</template>
