<script setup lang="ts">
import type { MediaInfo } from '@arrhub/contracts';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { computed } from 'vue';
import type { SidecarTrack } from './sidecar-subtitles';
import { audioLabel, subtitleLabel } from './tracks';

/**
 * Audio and subtitle choice, from the file's media info. Where the browser can't switch, the
 * choice is shown but greyed out, with what to do instead.
 */
defineProps<{
  info: MediaInfo;
  /** Whether the browser lets the audio track change. Only Safari does. */
  audioSwitchable: boolean;
  /** Whether the browser found the subtitles inside the file. */
  subtitlesShowable: boolean;
  /** Subtitle files beside the video, which every browser can show. */
  sidecars: SidecarTrack[];
}>();

/** The position of the audio track among the file's audio tracks. */
const audio = defineModel<number>('audio', { required: true });
/** The position of the subtitles among the file's subtitles, or -1 for none. */
const subtitles = defineModel<number>('subtitles', { required: true });
/** The subtitle file shown, by name, or undefined for none. */
const sidecar = defineModel<string | undefined>('sidecar', { required: true });

// One list for both: `file:<name>` for a subtitle file, else the position inside the video.
const filePrefix = 'file:';
const subtitleChoice = computed(() =>
  sidecar.value === undefined ? String(subtitles.value) : `${filePrefix}${sidecar.value}`,
);
const choose = (value: unknown) => {
  const choice = String(value);
  if (choice.startsWith(filePrefix)) {
    sidecar.value = choice.slice(filePrefix.length);
    subtitles.value = -1;
  } else {
    sidecar.value = undefined;
    subtitles.value = Number(choice);
  }
};
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2">
    <Field>
      <FieldLabel for="player-audio">Audio</FieldLabel>
      <NativeSelect
        id="player-audio"
        class="w-full [&_select]:h-11 md:[&_select]:h-9"
        :model-value="String(audio)"
        :disabled="!audioSwitchable"
        @update:model-value="audio = Number($event)"
      >
        <NativeSelectOption v-if="info.audio.length === 0" value="0">No audio</NativeSelectOption>
        <NativeSelectOption
          v-for="(track, position) in info.audio"
          :key="track.index"
          :value="String(position)"
        >
          {{ audioLabel(track, position) }}
        </NativeSelectOption>
      </NativeSelect>
      <FieldDescription v-if="info.audio.length > 1 && !audioSwitchable">
        This browser plays the first track. To choose another, open it in VLC, or use Safari.
      </FieldDescription>
    </Field>

    <Field>
      <FieldLabel for="player-subtitles">Subtitles</FieldLabel>
      <NativeSelect
        id="player-subtitles"
        class="w-full [&_select]:h-11 md:[&_select]:h-9"
        :model-value="subtitleChoice"
        :disabled="!subtitlesShowable && sidecars.length === 0"
        @update:model-value="choose"
      >
        <NativeSelectOption value="-1">
          {{ info.subtitles.length === 0 && sidecars.length === 0 ? 'None in this file' : 'Off' }}
        </NativeSelectOption>
        <NativeSelectOption
          v-for="track in sidecars"
          :key="track.fileName"
          :value="`${filePrefix}${track.fileName}`"
        >
          {{ track.label }}
        </NativeSelectOption>
        <NativeSelectOption
          v-for="(track, position) in info.subtitles"
          :key="track.index"
          :value="String(position)"
          :disabled="!subtitlesShowable"
        >
          {{ subtitleLabel(track, position) }}
        </NativeSelectOption>
      </NativeSelect>
      <FieldDescription v-if="info.subtitles.length > 0 && !subtitlesShowable">
        Browsers can't show subtitles stored inside a video file. Open it in VLC to watch with them.
      </FieldDescription>
    </Field>
  </div>
</template>
