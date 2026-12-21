<script setup lang="ts">
import type { AiEndpointSettings } from '@arrhub/contracts';
import { computed } from 'vue';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import SecretField from '../_shared/SecretField.vue';
import { type AiProtocol, protocolNames } from './endpoint-form';

/**
 * The fields of one AI endpoint: its address, model and key, and for a frontier model which API
 * it speaks. The key field is never filled in, as the server only says whether one is saved.
 */
const protocol = defineModel<AiProtocol>('protocol', { required: true });
const baseUrl = defineModel<string>('baseUrl', { required: true });
const model = defineModel<string>('model', { required: true });
const apiKey = defineModel<string | null | undefined>('apiKey', { required: true });
const props = defineProps<{
  /** Starts every id, so two endpoints can share a page. */
  idPrefix: string;
  saved: AiEndpointSettings | undefined;
  /** What is wrong, by field, for the fields that should show it now. */
  problems: Record<string, string | undefined>;
  /** Offer the choice between Anthropic and an OpenAI-compatible API. */
  chooseProtocol?: boolean;
  /** Saving forgets the saved key, because the address changed. */
  keyDropped?: boolean;
  addressPlaceholder: string;
  modelPlaceholder: string;
  keyDescription: string;
}>();
defineEmits<{ touch: [field: 'baseUrl' | 'model'] }>();

const anthropic = computed(() => protocol.value === 'anthropic');
const id = (field: string) => `${props.idPrefix}-${field}`;
const inputClass = 'h-11 md:h-9';
</script>

<template>
  <FieldGroup class="gap-5">
    <Field v-if="chooseProtocol">
      <FieldLabel :for="id('protocol')">API</FieldLabel>
      <NativeSelect :id="id('protocol')" v-model="protocol" :class="inputClass">
        <NativeSelectOption v-for="(name, value) in protocolNames" :key="value" :value>
          {{ name }}
        </NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field :data-invalid="!!problems['baseUrl'] || undefined">
      <FieldLabel :for="id('url')">Address</FieldLabel>
      <Input
        :id="id('url')"
        v-model="baseUrl"
        type="url"
        inputmode="url"
        spellcheck="false"
        autocomplete="off"
        :placeholder="anthropic ? 'https://api.anthropic.com' : addressPlaceholder"
        :aria-invalid="!!problems['baseUrl'] || undefined"
        :class="inputClass"
        @blur="$emit('touch', 'baseUrl')"
      />
      <FieldError v-if="problems['baseUrl']">{{ problems['baseUrl'] }}</FieldError>
      <FieldDescription v-else-if="anthropic">Leave it empty for Anthropic's own.</FieldDescription>
      <FieldDescription v-else>The address of its OpenAI-compatible API.</FieldDescription>
    </Field>
    <Field :data-invalid="!!problems['model'] || undefined">
      <FieldLabel :for="id('model')">Model</FieldLabel>
      <Input
        :id="id('model')"
        v-model="model"
        spellcheck="false"
        autocomplete="off"
        :placeholder="anthropic ? 'The current default' : modelPlaceholder"
        :aria-invalid="!!problems['model'] || undefined"
        :class="inputClass"
        @blur="$emit('touch', 'model')"
      />
      <FieldError v-if="problems['model']">{{ problems['model'] }}</FieldError>
      <FieldDescription v-else-if="anthropic">
        Leave it empty for Anthropic's current default.
      </FieldDescription>
    </Field>
    <SecretField
      :id="id('key')"
      v-model="apiKey"
      label="API key"
      :saved="saved?.hasApiKey ?? false"
      :description="keyDescription"
      removable
    />
    <p v-if="keyDropped" role="status" class="-mt-2 text-sm text-warning">
      The saved key is only kept for the same address. Give it again, or it is forgotten when you
      save.
    </p>
  </FieldGroup>
</template>
