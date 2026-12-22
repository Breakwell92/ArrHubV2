<script setup lang="ts">
import type { LibraryTitleDetail, MetadataResult } from '@arrhub/contracts';
import { CircleCheckIcon, LibraryIcon, PlusIcon, SlidersHorizontalIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import AddTitleForm from '@/features/library/AddTitleForm.vue';
import { statusDetails } from '@/features/library/format';
import AskButton from '@/features/requests/AskButton.vue';
import { keyOf, useDiscoverStore } from './discover-store';
import { isAdmin } from '@/stores/session';

/**
 * Adds a title as Discover's cards do: in one tap with the defaults, or with the add sheet's
 * choices. Once it is in the library, a link to it instead.
 */
const props = defineProps<{ result: MetadataResult }>();

const store = useDiscoverStore();
const library = computed(() => store.libraryOf(props.result));
const outcome = computed(() => store.outcomes[keyOf(props.result)]);

const choosing = shallowRef(false);
const wide = useMediaQuery('(min-width: 768px)');
const onAdded = (title: LibraryTitleDetail) => {
  store.markAdded(props.result, title);
  choosing.value = false;
};
</script>

<template>
  <div class="flex flex-col gap-2">
    <div v-if="library" class="flex flex-wrap items-center gap-3">
      <span class="flex items-center gap-1.5 text-sm font-medium text-brand">
        <CircleCheckIcon class="size-4" aria-hidden="true" />
        In library
        <span class="font-normal text-muted-foreground">
          · {{ statusDetails[library.status].label }}
        </span>
      </span>
      <Button variant="outline" as-child>
        <RouterLink :to="`/library/${library.titleId}`">
          <LibraryIcon data-icon="inline-start" />
          Open in library
        </RouterLink>
      </Button>
    </div>
    <div v-else-if="isAdmin" class="flex flex-wrap gap-2">
      <Button
        :disabled="outcome?.state === 'adding'"
        :aria-label="`Add ${result.title}`"
        @click="store.quickAdd(result)"
      >
        <Spinner v-if="outcome?.state === 'adding'" data-icon="inline-start" />
        <PlusIcon v-else data-icon="inline-start" />
        Add
      </Button>
      <Button variant="outline" @click="choosing = true">
        <SlidersHorizontalIcon data-icon="inline-start" />
        Add with options
      </Button>
    </div>
    <AskButton v-else :result />
    <p v-if="outcome?.state === 'failed'" class="text-sm text-destructive" role="alert">
      {{ outcome.reason }}
    </p>

    <Sheet v-model:open="choosing">
      <SheetContent
        :side="wide ? 'right' : 'bottom'"
        class="max-h-[92dvh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+1rem)] data-[side=bottom]:rounded-t-xl data-[side=right]:sm:max-w-md"
      >
        <SheetHeader class="pr-12">
          <SheetTitle class="truncate">Add {{ result.title }}</SheetTitle>
          <SheetDescription>Choose how it is added.</SheetDescription>
        </SheetHeader>
        <div class="px-4">
          <AddTitleForm :result @added="onAdded" />
        </div>
      </SheetContent>
    </Sheet>
  </div>
</template>
