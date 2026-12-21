<script setup lang="ts">
import type { GameCategory, GameCategoryIndexer, GamePlatform, IndexerId } from '@arrhub/contracts';
import { PencilIcon, RotateCcwIcon, SaveIcon } from '@lucide/vue';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { problemMessage } from '@/features/settings/_shared/problem';
import { useResource } from '@/stores/_base/resource';
import PlatformChooser from './PlatformChooser.vue';
import { platformName } from './platforms';

/**
 * Which platforms each indexer's game categories hold. A search for a game asks only the
 * categories that hold its platform.
 */
const map = useResource((signal) => api.games.categories({ signal }), {
  isEmpty: ({ indexers }) => indexers.length === 0,
});
map.keepFresh();

/** The category being changed, as `indexerId:categoryId`, and its platforms so far. */
const editing = shallowRef<string>();
const draft = shallowRef<GamePlatform[]>([]);
const saving = shallowRef(false);
const failure = shallowRef<{ key: string; message: string }>();
const status = shallowRef('');

const keyOf = (indexerId: IndexerId, category: GameCategory) =>
  `${indexerId}:${String(category.id)}`;

const edit = (indexerId: IndexerId, category: GameCategory) => {
  editing.value = keyOf(indexerId, category);
  draft.value = [...category.platforms];
  failure.value = undefined;
};

const keep = (saved: GameCategoryIndexer) => {
  const data = map.data.value;
  if (!data) return;
  map.set({
    ...data,
    indexers: data.indexers.map((one) => (one.indexerId === saved.indexerId ? saved : one)),
  });
};

/** Saves the draft, or puts back the definition's platforms when `platforms` is null. */
const save = async (
  indexer: GameCategoryIndexer,
  category: GameCategory,
  platforms: GamePlatform[] | null,
) => {
  const key = keyOf(indexer.indexerId, category);
  saving.value = true;
  failure.value = undefined;
  try {
    keep(
      await api.games.setCategories({
        params: { indexerId: indexer.indexerId },
        body: { categories: [{ id: category.id, platforms }] },
      }),
    );
    editing.value = undefined;
    status.value = `Saved ${category.name} for ${indexer.name}.`;
  } catch (reason) {
    failure.value = { key, message: problemMessage(reason) };
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <div class="flex flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle><h2>Game categories</h2></CardTitle>
        <CardDescription>
          A search for a game asks each indexer only for the categories that hold its platform.
          Change a category when an indexer files a platform somewhere else.
        </CardDescription>
      </CardHeader>
      <CardContent v-if="status || map.state.value === 'empty'">
        <p role="status" class="text-sm text-muted-foreground empty:hidden">{{ status }}</p>
        <p v-if="map.state.value === 'empty'" class="text-sm text-muted-foreground">
          There are no indexers yet. Add one under Indexers first.
        </p>
      </CardContent>
    </Card>
    <LoadState :state="map.state.value" :error="map.error.value" @retry="map.refresh">
      <Card v-for="indexer in map.data.value?.indexers ?? []" :key="indexer.indexerId">
        <CardHeader>
          <CardTitle
            ><h3>{{ indexer.name }}</h3></CardTitle
          >
          <CardDescription v-if="indexer.error" class="text-warning">
            {{ indexer.error }}
          </CardDescription>
          <CardDescription v-else-if="indexer.categories.length === 0">
            It has no game categories.
          </CardDescription>
        </CardHeader>
        <CardContent v-if="indexer.categories.length > 0">
          <ul class="flex flex-col divide-y" :aria-label="`${indexer.name} categories`">
            <li
              v-for="category in indexer.categories"
              :key="category.id"
              class="flex flex-col gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div class="flex items-start gap-3">
                <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span class="flex flex-wrap items-center gap-2">
                    <span class="font-medium">{{ category.name }}</span>
                    <span class="text-xs text-muted-foreground">{{ category.id }}</span>
                    <Badge v-if="category.changed" variant="outline">Changed</Badge>
                  </span>
                  <span
                    v-if="editing !== keyOf(indexer.indexerId, category)"
                    class="flex flex-wrap gap-1"
                  >
                    <Badge
                      v-for="platform in category.platforms"
                      :key="platform"
                      variant="secondary"
                    >
                      {{ platformName(platform) }}
                    </Badge>
                    <span
                      v-if="category.platforms.length === 0"
                      class="text-xs text-muted-foreground"
                    >
                      No platforms: games aren't searched here.
                    </span>
                  </span>
                </div>
                <Button
                  v-if="editing !== keyOf(indexer.indexerId, category)"
                  variant="ghost"
                  size="icon"
                  class="size-11 shrink-0 md:size-9"
                  :aria-label="`Change ${category.name} for ${indexer.name}`"
                  :title="`Change ${category.name}`"
                  :disabled="saving"
                  @click="edit(indexer.indexerId, category)"
                >
                  <PencilIcon />
                </Button>
              </div>

              <div
                v-if="editing === keyOf(indexer.indexerId, category)"
                class="flex flex-col gap-3"
              >
                <span :id="`platforms-${keyOf(indexer.indexerId, category)}`" class="sr-only">
                  Platforms in {{ category.name }}
                </span>
                <PlatformChooser
                  v-model="draft"
                  :labelledby="`platforms-${keyOf(indexer.indexerId, category)}`"
                  :disabled="saving"
                />
                <Alert
                  v-if="failure?.key === keyOf(indexer.indexerId, category)"
                  variant="destructive"
                  role="alert"
                >
                  <AlertDescription>{{ failure.message }}</AlertDescription>
                </Alert>
                <div class="flex flex-wrap gap-2">
                  <Button
                    class="h-11 md:h-9"
                    :disabled="saving"
                    @click="save(indexer, category, draft)"
                  >
                    <Spinner v-if="saving" data-icon="inline-start" />
                    <SaveIcon v-else data-icon="inline-start" />
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    class="h-11 md:h-9"
                    :disabled="saving"
                    @click="editing = undefined"
                  >
                    Cancel
                  </Button>
                  <Button
                    v-if="category.changed"
                    variant="outline"
                    class="ml-auto h-11 md:h-9"
                    :disabled="saving"
                    @click="save(indexer, category, null)"
                  >
                    <RotateCcwIcon data-icon="inline-start" />
                    Back to the default
                  </Button>
                </div>
              </div>
            </li>
          </ul>
        </CardContent>
      </Card>
    </LoadState>
  </div>
</template>
