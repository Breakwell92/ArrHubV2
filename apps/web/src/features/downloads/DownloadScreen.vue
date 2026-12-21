<script setup lang="ts">
import type { MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { CircleCheckIcon, FileVideoIcon, PlayIcon, RotateCwIcon, SearchXIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBytes } from '@/features/library/format';
import AwayFromHomeNote from './AwayFromHomeNote.vue';
import DetailPage from './DetailPage.vue';
import { useFileLinks } from './file-links';
import SaveFileButton from './SaveFileButton.vue';
import SmallerCopy from './SmallerCopy.vue';

/** Saves one file, a film or an episode, to this phone, tablet or laptop. */
const props = defineProps<{ fileId: string }>();
const id = computed(() => props.fileId as MediaFileId);

const links = useFileLinks(id);
links.keepFresh();
watch(id, () => void links.refresh());

const notFound = computed(
  () => links.error.value instanceof ApiError && links.error.value.status === 404,
);
const saved = shallowRef(false);
</script>

<template>
  <DetailPage title="Save to this device">
    <div v-if="links.state.value === 'loading'" class="flex flex-col gap-3" aria-busy="true">
      <Skeleton class="h-24 w-full" />
      <Skeleton class="h-11 w-48" />
    </div>

    <Empty v-else-if="notFound">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">This file isn't in the library</h2>
        <EmptyDescription>It may have been replaced by a better copy, or removed.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/library">Go to the library</RouterLink></Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="!links.data.value">
      <EmptyHeader>
        <EmptyMedia variant="icon"><RotateCwIcon /></EmptyMedia>
        <h2 class="text-lg font-medium">The download link didn't load</h2>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="links.refresh()">Try again</Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <Card size="sm">
        <CardContent class="flex flex-col gap-4">
          <div class="flex min-w-0 items-start gap-3">
            <FileVideoIcon
              class="mt-0.5 size-5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="font-medium break-all" data-testid="file-name">
                {{ links.data.value.fileName }}
              </span>
              <span class="text-sm text-muted-foreground">
                {{ formatBytes(links.data.value.sizeBytes) }}
              </span>
            </div>
          </div>
          <div class="flex flex-col gap-2 sm:flex-row">
            <SaveFileButton
              :links="links.data.value"
              :renew="links.renew"
              size="lg"
              class="h-11 sm:h-10"
              @saved="saved = true"
            />
            <Button as-child variant="outline" size="lg" class="h-11 sm:h-10">
              <RouterLink :to="`/play/${links.data.value.id}`">
                <PlayIcon data-icon="inline-start" aria-hidden="true" />
                Play instead
              </RouterLink>
            </Button>
          </div>
        </CardContent>
      </Card>

      <SmallerCopy
        :file-id="links.data.value.id"
        :original-bytes="links.data.value.sizeBytes"
        @saved="saved = true"
      />

      <Alert v-if="saved" role="status">
        <CircleCheckIcon />
        <AlertTitle>Handed to your browser</AlertTitle>
        <AlertDescription>
          Its downloads list shows how far it has got. You can leave this page.
        </AlertDescription>
      </Alert>

      <AwayFromHomeNote :size-bytes="links.data.value.sizeBytes" saving />
    </template>
  </DetailPage>
</template>
