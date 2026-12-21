<script setup lang="ts">
import type { AttentionAction, AttentionEntry, AttentionKind, ReleaseId } from '@arrhub/contracts';
import {
  AudioLinesIcon,
  BotOffIcon,
  CircleHelpIcon,
  FileXIcon,
  FolderXIcon,
  HardDriveIcon,
  Link2OffIcon,
  SearchXIcon,
  ServerCrashIcon,
  ShieldAlertIcon,
  ThumbsUpIcon,
} from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import {
  type CardAction,
  cardActions,
  failureMessage,
  kindDetails,
  offerViews,
  settingsLinkOf,
  splitComparison,
  type Tone,
} from './items';
import OfferCompare from './OfferCompare.vue';
import ReleaseSubject from './ReleaseSubject.vue';
import ShortlistPicker from './ShortlistPicker.vue';

/**
 * One item that needs a choice: what happened, what it offers, and every answer as a button, so
 * each is one tap. While an answer is on its way the buttons wait; a refusal shows under the item,
 * which stays to try something else.
 */
const props = defineProps<{
  item: AttentionEntry;
  act: (action: AttentionAction) => Promise<unknown>;
}>();

const icons = {
  nothing_meets_requirements: SearchXIcon,
  ai_unreachable: BotOffIcon,
  low_confidence: CircleHelpIcon,
  approval_required: ThumbsUpIcon,
  failed_check: AudioLinesIcon,
  vpn_check_failed: ShieldAlertIcon,
  indexer_failing: ServerCrashIcon,
  disk_space_low: HardDriveIcon,
  library_mismatch: FileXIcon,
  media_folder_missing: FolderXIcon,
  hard_links_unavailable: Link2OffIcon,
} satisfies Record<AttentionKind, unknown>;

const tones: Record<Tone, string> = {
  brand: 'bg-primary/14 text-brand',
  warning: 'bg-warning/15 text-warning',
  destructive: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
  muted: 'bg-secondary text-muted-foreground',
};

const details = computed(() => kindDetails[props.item.kind]);
const actions = computed(() => cardActions(props.item));
const settingsLink = computed(() => settingsLinkOf(props.item));
const offers = computed(() => offerViews(props.item));
const text = computed(() =>
  props.item.kind === 'nothing_meets_requirements'
    ? splitComparison(props.item.message)
    : { message: props.item.message, comparison: undefined },
);

/** The action on its way: its button's name, or the release a Grab sends. */
const pending = shallowRef<string>();
const failure = shallowRef<string>();

const send = async (key: string, action: AttentionAction) => {
  if (pending.value !== undefined) return;
  pending.value = key;
  failure.value = undefined;
  try {
    await props.act(action);
  } catch (error) {
    failure.value = failureMessage(error);
  } finally {
    pending.value = undefined;
  }
};
const choose = ({ name, action }: CardAction) => send(name, action);
const grab = (releaseId: ReleaseId) => send(releaseId, { action: 'grab', releaseId });

const offerBusy = computed((): ReleaseId | boolean => {
  if (pending.value === undefined) return false;
  return offers.value.some((offer) => offer.releaseId === pending.value)
    ? (pending.value as ReleaseId)
    : true;
});
</script>

<template>
  <article
    class="flex flex-col gap-3 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10 md:p-4"
    :data-attention="item.id"
    :data-kind="item.kind"
    :aria-labelledby="`attention-${item.id}`"
    :aria-busy="pending !== undefined"
  >
    <header class="flex items-start gap-3">
      <span
        class="flex size-9 shrink-0 items-center justify-center rounded-lg"
        :class="tones[details.tone]"
        aria-hidden="true"
      >
        <component :is="icons[item.kind]" class="size-4.5" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col">
        <h2 :id="`attention-${item.id}`" class="truncate font-semibold" data-testid="heading">
          {{ item.titleName ?? details.label }}
        </h2>
        <p v-if="item.titleName" class="text-xs text-muted-foreground" data-testid="kind">
          {{ details.label }}
        </p>
      </div>
      <time
        class="shrink-0 text-xs text-faint-foreground"
        :datetime="item.updatedAt"
        :title="formatDateTime(item.updatedAt)"
      >
        {{ formatAgo(item.updatedAt) }}
      </time>
    </header>

    <p class="text-muted-foreground" data-testid="message">{{ text.message }}</p>

    <OfferCompare
      v-if="item.kind === 'nothing_meets_requirements' && offers.length > 0"
      :offers
      :comparison="text.comparison"
      :busy="offerBusy"
      @grab="grab"
    />
    <ShortlistPicker
      v-else-if="item.kind === 'ai_unreachable'"
      :offers
      :busy="offerBusy"
      @grab="grab"
    />
    <ReleaseSubject v-else :item />

    <p
      v-if="failure"
      role="alert"
      class="rounded-lg bg-destructive/10 px-3 py-2 text-destructive dark:bg-destructive/20"
      data-testid="failure"
    >
      {{ failure }}
    </p>

    <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" data-testid="actions">
      <Button v-if="settingsLink" as-child class="h-11 md:h-9" data-action="settings">
        <RouterLink :to="settingsLink.to">{{ settingsLink.label }}</RouterLink>
      </Button>
      <Button
        v-for="one in actions"
        :key="one.name"
        class="h-11 md:h-9"
        :variant="one.primary ? 'default' : 'outline'"
        :disabled="pending !== undefined"
        :data-action="one.name"
        @click="choose(one)"
      >
        <Spinner v-if="pending === one.name" data-icon="inline-start" />
        {{ one.label }}
      </Button>
    </div>
  </article>
</template>
