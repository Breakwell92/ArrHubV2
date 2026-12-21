<script setup lang="ts">
import type { MediaInfo } from '@arrhub/contracts';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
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
}>();

/** The position of the audio track among the file's audio tracks. */
const audio = defineModel<number>('audio', { required: true });
/** The position of the subtitles among the file's subtitles, or -1 for none. */
const subtitles = defineModel<number>('subtitles', { required: true });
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
        This browser plays the first track. To choose another, save the file and play it in an app
        such as VLC, or use Safari.
      </FieldDescription>
    </Field>

    <Field>
      <FieldLabel for="player-subtitles">Subtitles</FieldLabel>
      <NativeSelect
        id="player-subtitles"
        class="w-full [&_select]:h-11 md:[&_select]:h-9"
        :model-value="String(subtitles)"
        :disabled="!subtitlesShowable"
        @update:model-value="subtitles = Number($event)"
      >
        <NativeSelectOption value="-1">
          {{ info.subtitles.length === 0 ? 'None in this file' : 'Off' }}
        </NativeSelectOption>
        <NativeSelectOption
          v-for="(track, position) in info.subtitles"
          :key="track.index"
          :value="String(position)"
        >
          {{ subtitleLabel(track, position) }}
        </NativeSelectOption>
      </NativeSelect>
      <FieldDescription v-if="info.subtitles.length > 0 && !subtitlesShowable">
        Browsers can't show subtitles stored inside a video file. Save it to watch with them.
      </FieldDescription>
    </Field>
  </div>
</template>
