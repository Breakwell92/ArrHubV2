<script setup lang="ts">
import type { FileLinks } from '@arrhub/contracts';
import { CheckIcon, CopyIcon, MonitorPlayIcon } from '@lucide/vue';
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue';
import { Button, type ButtonVariants } from '@/components/ui/button';
import { isExpired } from '@/features/downloads/links';
import {
  absoluteUrl,
  androidVlcUrl,
  copyText,
  detectPlatform,
  iosVlcUrl,
  m3uPlaylist,
  type Platform,
  playlistName,
  saveTextFile,
} from './vlc';

/**
 * Plays the file in VLC instead, which handles what browsers can't: DTS, TrueHD, MKV and the
 * subtitles inside it. A phone opens VLC with a link; a computer saves a small playlist for it.
 */
const props = defineProps<{
  links: FileLinks;
  renew: () => Promise<FileLinks | undefined>;
  /** Left out, it is worked out from the browser. */
  platform?: Platform;
  variant?: ButtonVariants['variant'];
}>();

const platform = computed(() => props.platform ?? detectPlatform());
const stream = computed(() => absoluteUrl(props.links.streamUrl));
const appUrl = (links: FileLinks) => {
  const url = absoluteUrl(links.streamUrl);
  if (platform.value === 'ios') return iosVlcUrl(url);
  if (platform.value === 'android') return androidVlcUrl(url, links.fileName);
  return undefined;
};
const href = computed(() => appUrl(props.links));

const until = computed(() =>
  new Date(props.links.expiresAt).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }),
);

const current = async () => (isExpired(props.links) ? props.renew() : props.links);

/** On a phone the link opens VLC; old links are swapped for new ones first. */
const onOpen = async (event: MouseEvent) => {
  if (!isExpired(props.links)) return;
  event.preventDefault();
  const renewed = await props.renew();
  const url = renewed && appUrl(renewed);
  if (url) window.location.href = url;
};

const savePlaylist = async () => {
  const links = await current();
  if (!links) return;
  saveTextFile(
    playlistName(links.fileName),
    m3uPlaylist([{ name: links.fileName, url: absoluteUrl(links.streamUrl) }]),
  );
};

const copied = shallowRef(false);
const showLink = shallowRef(false);
const linkField = useTemplateRef<HTMLInputElement>('linkField');
const copy = async () => {
  const links = await current();
  if (!links) return;
  if (await copyText(absoluteUrl(links.streamUrl))) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 2500);
    return;
  }
  // No clipboard, such as over plain http: show the link, selected, to copy by hand.
  showLink.value = true;
  await nextTick();
  linkField.value?.focus();
  linkField.value?.select();
};
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="open-in-vlc" :data-platform="platform">
    <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <!-- Other buttons for the same file, such as Download, go first in the same row. -->
      <slot />
      <Button v-if="href" as-child :variant="variant ?? 'outline'" class="h-11 md:h-9">
        <a :href @click="onOpen">
          <MonitorPlayIcon data-icon="inline-start" aria-hidden="true" />
          Open in VLC
        </a>
      </Button>
      <Button
        v-else
        :variant="variant ?? 'outline'"
        class="h-11 md:h-9"
        title="Saves a small playlist that VLC opens"
        @click="savePlaylist"
      >
        <MonitorPlayIcon data-icon="inline-start" aria-hidden="true" />
        Open in VLC
      </Button>
      <Button variant="ghost" class="h-11 md:h-9" @click="copy">
        <component
          :is="copied ? CheckIcon : CopyIcon"
          data-icon="inline-start"
          aria-hidden="true"
        />
        {{ copied ? 'Copied' : 'Copy stream link' }}
      </Button>
    </div>
    <input
      v-if="showLink"
      ref="linkField"
      :value="stream"
      readonly
      aria-label="Stream link"
      class="h-11 w-full rounded-md border bg-background px-3 text-sm md:h-9"
      @focus="($event.target as HTMLInputElement).select()"
    />
    <p class="text-xs text-muted-foreground">
      <template v-if="!href">Open in VLC saves a small playlist that VLC opens. </template>
      Or copy the link, and in VLC choose Open Network Stream and paste it. It works until
      {{ until }}, wherever this device can reach ArrHub: at home, or over Tailscale.
    </p>
  </div>
</template>
