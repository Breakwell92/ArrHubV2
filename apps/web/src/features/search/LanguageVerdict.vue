<script setup lang="ts">
import type { ReleaseRow } from './releases';

/**
 * Where the language verdict badge goes. The language engine fills it in phase 2; until then it
 * holds the place, so the columns don't move when it arrives.
 */
defineProps<{ row: ReleaseRow }>();
</script>

<template>
  <span class="text-faint-foreground" title="The language check arrives in phase 2">—</span>
</template>
