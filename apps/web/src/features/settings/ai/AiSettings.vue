<script setup lang="ts">
import { ShieldCheckIcon } from '@lucide/vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import LoadState from '../_shared/LoadState.vue';
import { useAiSettingsStore } from './ai-settings-store';
import BehaviourCard from './BehaviourCard.vue';
import FallbackCard from './FallbackCard.vue';
import LocalModelCard from './LocalModelCard.vue';
import McpCard from './McpCard.vue';
import SpeechCheckCard from './SpeechCheckCard.vue';

/** Every AI behaviour as a setting: the models, what they may do, the speech check and MCP. */
const store = useAiSettingsStore();
store.keepFresh();

const sees = ['Release names', 'Indexer details', 'File lists', 'Your own settings and choices'];
const neverSees = ['Titles or descriptions from TMDB', 'Keys or passwords', 'File paths'];
</script>

<template>
  <div class="flex flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle><h2>AI</h2></CardTitle>
        <CardDescription>
          A model helps pick releases and check their language. Everything it does is set here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <section
          aria-labelledby="ai-privacy-title"
          class="flex flex-col gap-3 rounded-lg border border-brand/30 bg-primary/6 p-3.5"
          data-testid="ai-privacy"
        >
          <h3 id="ai-privacy-title" class="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheckIcon class="size-4 text-brand" aria-hidden="true" />
            What the AI sees
          </h3>
          <div class="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <p class="font-medium">Only</p>
              <ul class="mt-1 list-disc pl-5 text-muted-foreground">
                <li v-for="item in sees" :key="item">{{ item }}</li>
              </ul>
            </div>
            <div>
              <p class="font-medium">Never</p>
              <ul class="mt-1 list-disc pl-5 text-muted-foreground">
                <li v-for="item in neverSees" :key="item">{{ item }}</li>
              </ul>
            </div>
          </div>
        </section>
      </CardContent>
    </Card>

    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <template v-if="store.data">
        <LocalModelCard />
        <FallbackCard />
        <BehaviourCard />
        <SpeechCheckCard />
      </template>
    </LoadState>
    <McpCard />
  </div>
</template>
