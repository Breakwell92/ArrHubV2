<script setup lang="ts">
import type { AttentionAction, AttentionEntry } from '@arrhub/contracts';
import { BellIcon, CheckCheckIcon, RotateCwIcon } from '@lucide/vue';
import { shallowRef } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import ScreenPage from '@/layouts/ScreenPage.vue';
import AttentionCard from './AttentionCard.vue';
import { useAttentionStore } from './attention-store';
import { isAlreadyResolved, kindDetails } from './items';

/**
 * Everything that waits for a choice, each answered with one tap, in place of phone alerts. The
 * server pushes new and refreshed items and the ones resolved elsewhere, so nothing here polls.
 */
const store = useAttentionStore();
store.keepFresh();

const announcement = shallowRef('');

const done: Record<AttentionAction['action'], string> = {
  grab: 'Grabbed a release for',
  search_again: 'Searching again for',
  keep_anyway: 'Kept',
  wait_for_match: 'Waiting for a match for',
  dismiss: 'Dismissed',
};

const said = (item: AttentionEntry, action: AttentionAction['action']) => {
  // For an item about the server, "search again" runs the VPN check again, and it passed.
  if (item.titleName === undefined && action === 'search_again') return 'The VPN check passed';
  return item.titleName === undefined
    ? `${done[action]}: ${kindDetails[item.kind].label}`
    : `${done[action]} ${item.titleName}`;
};

/** Sends one answer. A refusal goes back to the card, which shows it and keeps the item. */
const act = (item: AttentionEntry) => async (action: AttentionAction) => {
  try {
    await store.act(item.id, action);
    announcement.value = said(item, action.action);
  } catch (error) {
    // Answered on another device, so there's nothing left to choose here.
    if (!isAlreadyResolved(error)) throw error;
    store.forget(item.id);
    announcement.value = `${item.titleName ?? kindDetails[item.kind].label}: already dealt with`;
  }
};
</script>

<template>
  <ScreenPage title="Needs attention">
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
    <p
      v-if="announcement"
      aria-hidden="true"
      class="rounded-lg bg-secondary px-3 py-2 text-sm"
      data-testid="announcement"
    >
      {{ announcement }}
    </p>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the list</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      class="flex flex-col gap-3"
      aria-busy="true"
      aria-label="Loading what needs attention"
    >
      <Skeleton v-for="index in 3" :key="index" class="h-36 w-full rounded-xl" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><BellIcon /></EmptyMedia>
        <EmptyTitle>The list didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" class="h-11 md:h-9" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><CheckCheckIcon /></EmptyMedia>
        <EmptyTitle>Nothing needs you</EmptyTitle>
        <EmptyDescription>
          When V2 can't decide by itself, the choice waits here for one tap.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>

    <ul v-else class="flex max-w-3xl flex-col gap-3" aria-label="Needs attention">
      <li v-for="item in store.data" :key="item.id">
        <AttentionCard :item :act="act(item)" />
      </li>
    </ul>
  </ScreenPage>
</template>
