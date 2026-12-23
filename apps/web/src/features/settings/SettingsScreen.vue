<script setup lang="ts">
import { ChevronLeftIcon, ChevronRightIcon } from '@lucide/vue';
import { computed, toValue } from 'vue';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { settingsSections } from '@/app/features';
import NavBadge from '@/layouts/NavBadge.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { may } from '@/stores/session';

// A wide screen shows the list beside the section. A phone shows the list, then the section.
const route = useRoute();
const atList = computed(() => route.path.replace(/\/$/, '') === '/settings');
const visible = settingsSections
  .filter(({ access }) => may(access))
  .map((section) => ({ section, badge: section.useBadge?.() ?? 0 }));
const sections = computed(() =>
  visible.map(({ section, badge }, index) => {
    const to = `/settings/${section.path}`;
    const shown = atList.value && index === 0;
    return { ...section, to, active: route.path === to, shown, badge: toValue(badge) };
  }),
);
</script>

<template>
  <ScreenPage title="Settings">
    <div class="flex flex-col gap-4 md:flex-row md:gap-6">
      <nav
        aria-label="Settings"
        class="flex-col gap-0.5 md:flex md:w-45 md:shrink-0"
        :class="atList ? 'flex' : 'hidden'"
      >
        <RouterLink
          v-for="section in sections"
          :key="section.path"
          :to="section.to"
          :aria-current="section.active ? 'page' : undefined"
          class="flex min-h-12 items-center gap-2.5 rounded-md px-2.5 text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9 md:text-[13.5px] md:pointer-coarse:min-h-11"
          :class="
            section.active
              ? 'bg-primary/14 text-brand'
              : [
                  'text-muted-foreground hover:bg-accent',
                  section.shown && 'md:bg-primary/14 md:text-brand',
                ]
          "
        >
          <component :is="section.icon" class="size-4.5 shrink-0" />
          <span class="flex-1">{{ section.label }}</span>
          <NavBadge :count="section.badge" />
          <ChevronRightIcon class="size-4.5 text-faint-foreground md:hidden" />
        </RouterLink>
      </nav>
      <div class="min-w-0 max-w-140 flex-1" :class="atList && 'hidden md:block'">
        <RouterLink
          to="/settings"
          class="mb-2 -ml-1 flex min-h-11 w-fit items-center gap-1 rounded-md pr-3 font-medium text-brand md:hidden"
        >
          <ChevronLeftIcon class="size-5" />
          All settings
        </RouterLink>
        <RouterView />
      </div>
    </div>
  </ScreenPage>
</template>
