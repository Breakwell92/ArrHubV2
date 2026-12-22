<script setup lang="ts">
import type { RequestStatus, TitleRequest } from '@arrhub/contracts';
import { CheckIcon, InboxIcon, XIcon } from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { detailPath } from '@/features/discover/links';
import { mediaTypeLabels } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import { formatAgo } from '@/features/queue/format';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { isAdmin } from '@/stores/session';
import { useRequestsStore } from './requests-store';

/** For an admin, what members asked for and a yes or no. For a member, how their own stand. */
const store = useRequestsStore();
store.keepFresh();

const groups = computed(() => {
  const items = store.data ?? [];
  return [
    { label: 'Waiting', items: items.filter(({ status }) => status === 'waiting') },
    { label: 'Answered', items: items.filter(({ status }) => status !== 'waiting') },
  ].filter((group) => group.items.length > 0);
});
const statusLabels: Record<RequestStatus, string> = {
  waiting: 'Waiting',
  approved: 'Approved',
  declined: 'Declined',
};
const pathOf = (request: TitleRequest) =>
  request.titleId ? `/library/${request.titleId}` : (detailPath(request) ?? '/discover');
const factsOf = (request: TitleRequest) =>
  [
    request.year,
    mediaTypeLabels[request.mediaType],
    isAdmin.value ? request.member.name : undefined,
    formatAgo(request.createdAt),
  ]
    .filter(Boolean)
    .join(' · ');
</script>

<template>
  <ScreenPage title="Requests">
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <Empty v-if="store.state === 'empty'">
        <EmptyHeader>
          <EmptyMedia variant="icon"><InboxIcon /></EmptyMedia>
          <EmptyTitle>No requests</EmptyTitle>
          <EmptyDescription>
            <template v-if="isAdmin">What members ask for shows up here.</template>
            <template v-else>Find something in Discover, then ask for it.</template>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent v-if="!isAdmin">
          <Button as-child class="h-11 md:h-9">
            <RouterLink to="/discover">Open Discover</RouterLink>
          </Button>
        </EmptyContent>
      </Empty>
      <div v-else class="flex max-w-3xl flex-col gap-6">
        <section v-for="group in groups" :key="group.label" class="flex flex-col gap-1">
          <h2 class="font-medium">{{ group.label }}</h2>
          <ul class="flex flex-col divide-y" :aria-label="group.label">
            <li
              v-for="request in group.items"
              :key="request.id"
              class="flex flex-wrap items-center gap-3 py-3"
              data-request
            >
              <RouterLink
                :to="pathOf(request)"
                class="flex min-h-11 min-w-0 flex-1 basis-52 items-center gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <PosterImage :src="request.posterUrl" class="w-11 shrink-0" />
                <span class="flex min-w-0 flex-col gap-0.5">
                  <span class="truncate font-medium">{{ request.title }}</span>
                  <span class="text-sm text-muted-foreground">{{ factsOf(request) }}</span>
                </span>
              </RouterLink>
              <div class="flex items-center gap-2">
                <Badge
                  v-if="request.status !== 'waiting'"
                  :variant="request.status === 'approved' ? 'secondary' : 'outline'"
                >
                  {{ statusLabels[request.status] }}
                </Badge>
                <template v-else-if="isAdmin">
                  <Button
                    class="h-11 md:h-9"
                    :disabled="store.busy.has(request.id)"
                    :aria-label="`Approve ${request.title}`"
                    @click="store.approve(request)"
                  >
                    <Spinner v-if="store.busy.has(request.id)" data-icon="inline-start" />
                    <CheckIcon v-else data-icon="inline-start" />
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    class="h-11 md:h-9"
                    :disabled="store.busy.has(request.id)"
                    :aria-label="`Decline ${request.title}`"
                    @click="store.decline(request)"
                  >
                    Decline
                  </Button>
                </template>
                <Button
                  v-if="!isAdmin || request.status !== 'waiting'"
                  variant="ghost"
                  size="icon"
                  class="size-11 md:size-9"
                  :disabled="store.busy.has(request.id)"
                  :aria-label="
                    request.status === 'waiting'
                      ? `Take back ${request.title}`
                      : `Clear ${request.title}`
                  "
                  @click="store.remove(request)"
                >
                  <XIcon />
                </Button>
              </div>
              <p
                v-if="store.failures[request.id]"
                role="alert"
                class="w-full text-sm text-destructive"
              >
                {{ store.failures[request.id] }}
              </p>
            </li>
          </ul>
        </section>
      </div>
    </LoadState>
  </ScreenPage>
</template>
