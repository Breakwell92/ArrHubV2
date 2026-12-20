<script setup lang="ts">
import { KeyRoundIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

/**
 * A password or key that the server never sends back. It shows whether one is saved, and offers a
 * field to replace it, which always starts empty. The model is what to send: `undefined` keeps the
 * saved one, a string replaces it, and `null` removes it.
 */
const secret = defineModel<string | null | undefined>({ required: true });
const props = defineProps<{
  id: string;
  label: string;
  /** Whether the server has one saved. */
  saved: boolean;
  description?: string;
  /** Offer to remove the saved one. */
  removable?: boolean;
}>();

const replacing = computed(() => typeof secret.value === 'string');
const inputShown = computed(() => !props.saved || replacing.value);
const text = computed({
  get: () => secret.value ?? '',
  // Clearing the field of a new secret means there is none to send.
  set: (value: string) => {
    secret.value = value === '' && !props.saved ? undefined : value;
  },
});
</script>

<template>
  <Field>
    <FieldLabel :for="inputShown ? id : undefined">{{ label }}</FieldLabel>
    <div v-if="saved && secret === undefined" class="flex flex-wrap items-center gap-2">
      <span
        :id
        data-testid="secret-saved"
        class="flex min-h-11 flex-1 items-center gap-2 text-sm text-muted-foreground md:min-h-9"
      >
        <KeyRoundIcon class="size-4 text-brand" aria-hidden="true" />
        Saved. It is never shown again.
      </span>
      <Button type="button" variant="outline" class="h-11 md:h-9" @click="secret = ''">
        Replace
      </Button>
      <Button
        v-if="removable"
        type="button"
        variant="ghost"
        class="h-11 text-destructive md:h-9"
        @click="secret = null"
      >
        Remove
      </Button>
    </div>
    <div v-else-if="secret === null" class="flex flex-wrap items-center gap-2">
      <span class="flex min-h-11 flex-1 items-center text-sm text-warning md:min-h-9">
        Removed when you save.
      </span>
      <Button type="button" variant="outline" class="h-11 md:h-9" @click="secret = undefined">
        Undo
      </Button>
    </div>
    <div v-else class="flex gap-2">
      <Input
        :id
        v-model="text"
        type="password"
        autocomplete="new-password"
        spellcheck="false"
        class="h-11 md:h-9"
        :placeholder="saved ? 'New value' : ''"
      />
      <Button
        v-if="saved"
        type="button"
        variant="ghost"
        class="h-11 md:h-9"
        @click="secret = undefined"
      >
        Keep saved
      </Button>
    </div>
    <FieldDescription v-if="description">{{ description }}</FieldDescription>
  </Field>
</template>
