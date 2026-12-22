<script setup lang="ts">
import type { DiscoverUnavailable } from '@arrhub/contracts';
import { KeyRoundIcon } from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isAdmin } from '@/stores/session';

/**
 * Why Discover has no films or series: TMDB has no key, or refused the one it has. The key is set
 * on the server, so this says how and links to Settings.
 */
const props = defineProps<{ unavailable: readonly DiscoverUnavailable[] }>();

const refused = computed(() =>
  props.unavailable.some((entry) => entry.reason === 'tmdb_key_refused'),
);
</script>

<template>
  <Alert role="status" data-notice="tmdb">
    <KeyRoundIcon />
    <AlertTitle>Films and series need a TMDB key</AlertTitle>
    <AlertDescription class="flex flex-col items-start gap-3">
      <p v-if="!isAdmin">Only anime are here until whoever runs this server sets one.</p>
      <p v-else-if="refused">
        TMDB refused the key this server has. Check it, then restart ArrHub. Anime come from
        AniList, which needs no key.
      </p>
      <p v-else>
        Discover only has anime until the server has a key from TMDB. Set
        <code class="font-mono text-xs">ARRHUB_SECRET_TMDB</code> where ArrHub runs, or
        <code class="font-mono text-xs">secrets.tmdb</code> in its config file, and restart it.
      </p>
      <Button v-if="isAdmin" variant="outline" as-child>
        <RouterLink to="/settings/system">Open Settings</RouterLink>
      </Button>
    </AlertDescription>
  </Alert>
</template>
