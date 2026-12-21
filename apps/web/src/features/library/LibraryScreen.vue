<script setup lang="ts">
import type { LibrarySection } from '@arrhub/contracts';
import SectionLibrary from './SectionLibrary.vue';

/** One part of the library. The key gives each its own screen when moving between them. */
defineProps<{ section: LibrarySection }>();
</script>

<template>
  <SectionLibrary :key="section" :section-id="section" />
</template>
