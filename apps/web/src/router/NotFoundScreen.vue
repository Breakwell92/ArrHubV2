<script setup lang="ts">
import { CompassIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import ScreenPage from '@/layouts/ScreenPage.vue';
</script>

<template>
  <ScreenPage title="Not found">
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><CompassIcon /></EmptyMedia>
        <EmptyTitle>There's no page here</EmptyTitle>
        <EmptyDescription>The link may be old or mistyped.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child><RouterLink to="/library">Go to the library</RouterLink></Button>
      </EmptyContent>
    </Empty>
  </ScreenPage>
</template>
