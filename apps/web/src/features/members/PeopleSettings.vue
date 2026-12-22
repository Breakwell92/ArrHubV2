<script setup lang="ts">
import type { Member } from '@arrhub/contracts';
import { PencilIcon, QrCodeIcon, UserPlusIcon } from '@lucide/vue';
import { shallowRef } from 'vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import LoadState from '../settings/_shared/LoadState.vue';
import InviteDialog from './InviteDialog.vue';
import MemberDialog from './MemberDialog.vue';
import { useMembersStore } from './members-store';
import { roles } from './roles';

/** Who may sign in, with a code to show them on this screen. */
const store = useMembersStore();
store.keepFresh();

const inviting = shallowRef<Member>();
const editing = shallowRef<Member | 'new'>();

const devicesOf = (member: Member) => {
  if (!member.joined) return "Hasn't joined yet";
  const count = store.data?.devices.filter(({ memberId }) => memberId === member.id).length ?? 0;
  return count === 1 ? '1 device' : `${String(count)} devices`;
};
const onCreated = (member: Member) => {
  editing.value = undefined;
  inviting.value = member;
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>People</h2></CardTitle>
      <CardDescription>
        Add someone, then show them the code on this screen. They scan it with their phone's camera,
        choose a password, and are signed in.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
        <div class="flex flex-col gap-4">
          <Button class="h-11 self-start md:h-9" @click="editing = 'new'">
            <UserPlusIcon data-icon="inline-start" />
            Add someone
          </Button>
          <p v-if="store.data?.members.length === 0" class="text-sm text-muted-foreground">
            Nobody yet.
          </p>
          <ul class="flex flex-col divide-y" aria-label="People">
            <li
              v-for="member in store.data?.members"
              :key="member.id"
              class="flex items-center gap-2 py-3"
            >
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <span class="truncate font-medium">{{ member.name }}</span>
                <span class="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                  <Badge variant="secondary">{{ roles[member.role].label }}</Badge>
                  {{ devicesOf(member) }}
                </span>
              </div>
              <Button
                variant="outline"
                class="h-11 md:h-9"
                :aria-label="`Invite ${member.name}`"
                @click="inviting = member"
              >
                <QrCodeIcon data-icon="inline-start" />
                Invite
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="size-11 md:size-9"
                :aria-label="`Edit ${member.name}`"
                @click="editing = member"
              >
                <PencilIcon />
              </Button>
            </li>
          </ul>
        </div>
      </LoadState>
    </CardContent>
    <MemberDialog :target="editing" @close="editing = undefined" @created="onCreated" />
    <InviteDialog :target="inviting" @close="inviting = undefined" />
  </Card>
</template>
