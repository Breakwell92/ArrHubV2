<script setup lang="ts">
import { type Device, type Member, type MemberRole } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { computed, shallowRef, watch } from 'vue';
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { formatAgo } from '../queue/format';
import { problemMessage } from '../settings/_shared/problem';
import SettingsSwitch from '../settings/_shared/SettingsSwitch.vue';
import { useMembersStore } from './members-store';
import { roleNames, roles } from './roles';

/** Adds someone, or changes what they may do and where they are signed in. */
const props = defineProps<{ target: Member | 'new' | undefined }>();
const emit = defineEmits<{ close: []; created: [member: Member] }>();
const store = useMembersStore();

const shown = shallowRef<Member | 'new'>('new');
const name = shallowRef('');
const role = shallowRef<MemberRole>('member');
const canDownload = shallowRef(true);
const removing = shallowRef(false);
const sending = shallowRef(false);
const failure = shallowRef<string>();
watch(
  () => props.target,
  (target) => {
    if (!target) return;
    shown.value = target;
    const from = target === 'new' ? undefined : target;
    name.value = from?.name ?? '';
    role.value = from?.role ?? 'member';
    canDownload.value = from?.canDownload ?? true;
    removing.value = false;
    failure.value = undefined;
  },
  { immediate: true },
);

const member = computed(() => (shown.value === 'new' ? undefined : shown.value));
const devices = computed(
  () => store.data?.devices.filter(({ memberId }) => memberId === member.value?.id) ?? [],
);

const attempt = async (action: () => Promise<void>) => {
  if (sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    await action();
  } catch (reason) {
    failure.value =
      reason instanceof ApiError && reason.status === 409
        ? 'Someone else has that name. Names are for signing in, so each is different.'
        : problemMessage(reason);
  } finally {
    sending.value = false;
  }
};
const save = () =>
  attempt(async () => {
    const draft = { name: name.value.trim(), role: role.value, canDownload: canDownload.value };
    if (member.value) {
      await store.update(member.value.id, draft);
      emit('close');
    } else {
      emit('created', await store.create(draft));
    }
  });
const remove = () =>
  attempt(async () => {
    if (member.value) await store.remove(member.value.id);
    emit('close');
  });
const signOut = (device: Device) => attempt(() => store.signOutDevice(device.id));
</script>

<template>
  <AlertDialog
    :open="target !== undefined"
    @update:open="(open) => !open && !sending && emit('close')"
  >
    <AlertDialogContent
      class="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)]! gap-4 overflow-y-auto sm:max-w-md!"
    >
      <template v-if="removing && member">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {{ member.name }}?</AlertDialogTitle>
          <AlertDialogDescription>
            They are signed out everywhere at once, and their invites stop working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
        <AlertDialogFooter>
          <Button variant="outline" class="h-11 md:h-9" @click="removing = false">Keep</Button>
          <Button variant="destructive" class="h-11 md:h-9" :disabled="sending" @click="remove">
            <Spinner v-if="sending" data-icon="inline-start" />
            Remove
          </Button>
        </AlertDialogFooter>
      </template>

      <template v-else>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ member ? `Edit ${member.name}` : 'Add someone' }}</AlertDialogTitle>
          <AlertDialogDescription>
            {{
              member
                ? 'Changes count from the next thing they do.'
                : 'Next, you get a code for them to scan.'
            }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form id="member-form" class="flex flex-col gap-4" @submit.prevent="save">
          <Field>
            <FieldLabel for="member-name">Name</FieldLabel>
            <Input
              id="member-name"
              v-model="name"
              autocomplete="off"
              spellcheck="false"
              maxlength="60"
              required
              class="h-11 md:h-9"
            />
            <FieldDescription>They sign in with it.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel for="member-role">What they may do</FieldLabel>
            <NativeSelect id="member-role" v-model="role" class="w-full">
              <NativeSelectOption v-for="option in roleNames" :key="option" :value="option">
                {{ roles[option].label }}
              </NativeSelectOption>
            </NativeSelect>
            <FieldDescription>{{ roles[role].explanation }}</FieldDescription>
          </Field>
          <label v-if="role === 'member'" class="flex min-h-11 items-center gap-3 text-sm">
            <span class="flex-1">May download files to their own device</span>
            <SettingsSwitch v-model="canDownload" />
          </label>
          <section v-if="devices.length > 0" class="flex flex-col gap-1">
            <h3 class="text-sm font-medium">Signed in on</h3>
            <ul class="flex flex-col divide-y">
              <li
                v-for="device in devices"
                :key="device.id"
                class="flex items-center gap-3 py-2 text-sm"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate">{{ device.name }}</span>
                  <span class="text-muted-foreground">
                    {{
                      device.lastSeenAt ? `Used ${formatAgo(device.lastSeenAt)}` : 'Not used yet'
                    }}
                  </span>
                </span>
                <Button
                  variant="outline"
                  class="h-11 md:h-9"
                  :disabled="sending"
                  :aria-label="`Sign out ${device.name}`"
                  @click="signOut(device)"
                >
                  Sign out
                </Button>
              </li>
            </ul>
          </section>
          <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
        </form>
        <AlertDialogFooter>
          <Button
            v-if="member"
            variant="ghost"
            class="h-11 text-destructive sm:mr-auto md:h-9"
            @click="removing = true"
          >
            Remove
          </Button>
          <AlertDialogCancel class="h-11 md:h-9" :disabled="sending">Cancel</AlertDialogCancel>
          <Button
            type="submit"
            form="member-form"
            class="h-11 md:h-9"
            :disabled="sending || !name.trim()"
          >
            <Spinner v-if="sending" data-icon="inline-start" />
            {{ member ? 'Save' : 'Add' }}
          </Button>
        </AlertDialogFooter>
      </template>
    </AlertDialogContent>
  </AlertDialog>
</template>
