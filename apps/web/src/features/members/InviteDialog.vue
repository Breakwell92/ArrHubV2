<script setup lang="ts">
import type { Invite, InviteLifetime, Member } from '@arrhub/contracts';
import { CircleCheckIcon, CopyIcon, RotateCwIcon, Share2Icon } from '@lucide/vue';
import { useIntervalFn, useNow } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '../queue/format';
import { useGeneralSettingsStore } from '../settings/_shared/general-settings-store';
import { problemMessage } from '../settings/_shared/problem';
import { useMembersStore } from './members-store';
import QrCode from './QrCode.vue';

/**
 * Shows someone their invite as a code to scan, or gives a link to send. Open while `target` is
 * set. Each opening makes a new invite, and the last one stops working.
 */
const props = defineProps<{ target: Member | undefined }>();
const emit = defineEmits<{ close: [] }>();

const store = useMembersStore();
const settings = useGeneralSettingsStore();
settings.keepFresh();

// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<Member>();
const invite = shallowRef<Invite>();
const lifetime = shallowRef<InviteLifetime>('10_minutes');
const failure = shallowRef<string>();
const status = shallowRef('');

const link = computed(() =>
  invite.value
    ? `${new URL(invite.value.address ?? window.location.origin).origin}/join#${invite.value.secret}`
    : '',
);
const host = computed(() => (link.value ? new URL(link.value).host : ''));
const now = useNow({ scheduler: (update) => useIntervalFn(update, 1000) });
const expired = computed(
  () => invite.value !== undefined && Date.parse(invite.value.expiresAt) <= now.value.getTime(),
);
const onlyAtHome = computed(
  () => settings.data !== undefined && settings.data.addresses.family === undefined,
);

let latest = 0;
const make = async (next: InviteLifetime) => {
  const member = props.target;
  if (!member) return;
  latest += 1;
  const mine = latest;
  invite.value = undefined;
  lifetime.value = next;
  failure.value = undefined;
  status.value = '';
  try {
    const made = await store.invite(member.id, next);
    if (mine === latest) invite.value = made;
  } catch (reason) {
    if (mine === latest) failure.value = problemMessage(reason);
  }
};

watch(
  () => props.target,
  (target) => {
    latest += 1;
    invite.value = undefined;
    if (!target) return;
    shown.value = target;
    void make('10_minutes');
  },
  { immediate: true },
);

/** Someone who joins for the first time shows up here, so nobody has to ask if it worked. */
const joined = computed(
  () =>
    shown.value?.joined === false &&
    store.data?.members.some(({ id, joined: is }) => id === shown.value?.id && is) === true,
);
useIntervalFn(() => {
  if (props.target?.joined === false && !joined.value) void store.refresh();
}, 3000);

const canShare = typeof navigator.share === 'function';
const send = async () => {
  try {
    if (canShare) {
      await navigator.share({ title: 'Join ArrHub', url: link.value });
    } else {
      await navigator.clipboard.writeText(link.value);
      status.value = 'Copied.';
    }
  } catch (reason) {
    // They closed the share sheet.
    if (reason instanceof DOMException && reason.name === 'AbortError') return;
    status.value = 'Select the link and copy it.';
  }
};
</script>

<template>
  <AlertDialog :open="target !== undefined" @update:open="(open) => !open && emit('close')">
    <AlertDialogContent
      v-if="shown"
      class="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)]! gap-4 overflow-y-auto sm:max-w-sm!"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>Invite {{ shown.name }}</AlertDialogTitle>
        <AlertDialogDescription>
          <template v-if="joined">{{ shown.name }} has joined.</template>
          <template v-else-if="lifetime === '10_minutes'">
            They scan this with their phone's camera, then choose a password.
          </template>
          <template v-else>Send this link only to {{ shown.name }}. It lets them in.</template>
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div v-if="joined" role="status" class="flex justify-center py-6">
        <CircleCheckIcon class="size-16 text-brand" aria-hidden="true" />
        <span class="sr-only">{{ shown.name }} has joined</span>
      </div>
      <Alert v-else-if="failure" variant="destructive" role="alert">
        <AlertDescription class="flex flex-col items-start gap-3">
          {{ failure }}
          <Button variant="outline" class="h-11 md:h-9" @click="make(lifetime)">Try again</Button>
        </AlertDescription>
      </Alert>
      <Skeleton v-else-if="!invite" class="mx-auto aspect-square w-full max-w-64" />
      <div v-else-if="expired" class="flex flex-col items-center gap-3 py-6 text-center">
        <p class="text-muted-foreground">This invite's time ran out.</p>
        <Button class="h-11 md:h-9" @click="make(lifetime)">
          <RotateCwIcon data-icon="inline-start" />
          Make a new one
        </Button>
      </div>
      <div v-else class="flex min-w-0 flex-col gap-3">
        <QrCode
          v-if="lifetime === '10_minutes'"
          :value="link"
          :label="`Invite code for ${shown.name}`"
          class="mx-auto w-full max-w-64"
        />
        <template v-else>
          <code
            class="rounded-md border bg-muted px-3 py-2 text-xs break-all select-all"
            data-invite-link
            >{{ link }}</code
          >
          <Button class="h-11 md:h-9" @click="send">
            <Share2Icon v-if="canShare" data-icon="inline-start" />
            <CopyIcon v-else data-icon="inline-start" />
            {{ canShare ? 'Send the link' : 'Copy the link' }}
          </Button>
          <p role="status" class="text-center text-sm text-muted-foreground empty:hidden">
            {{ status }}
          </p>
        </template>
        <p class="text-center text-sm text-muted-foreground">
          Works once, until {{ formatDateTime(invite.expiresAt) }}.
        </p>
        <Alert v-if="onlyAtHome" data-only-at-home>
          <AlertDescription>
            It opens {{ host }}, which only works on your home network or Tailscale until a family
            address is set in Remote access.
          </AlertDescription>
        </Alert>
      </div>

      <AlertDialogFooter>
        <Button
          v-if="!joined"
          variant="outline"
          class="h-11 md:h-9"
          @click="make(lifetime === '10_minutes' ? '1_day' : '10_minutes')"
        >
          {{ lifetime === '10_minutes' ? 'Send a link instead' : 'Show a code instead' }}
        </Button>
        <AlertDialogCancel class="h-11 md:h-9">Done</AlertDialogCancel>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
