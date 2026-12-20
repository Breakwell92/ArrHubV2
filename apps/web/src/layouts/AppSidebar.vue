<script setup lang="ts">
import { ChevronLeftIcon, ChevronRightIcon } from '@lucide/vue';
import { useLocalStorage, useMediaQuery } from '@vueuse/core';
import { computed } from 'vue';
import { TooltipProvider } from '@/components/ui/tooltip';
import AppLogo from './AppLogo.vue';
import SidebarRow from './SidebarRow.vue';
import type { NavItem } from './useNavigation';

const props = defineProps<{ items: NavItem[]; paused: boolean }>();

const collapsedByUser = useLocalStorage('arrhub.sidebar-collapsed', false);
// As in v1, a narrow window has no room for labels, whatever the user chose.
const narrow = useMediaQuery('(max-width: 860px)');
const collapsed = computed(() => collapsedByUser.value || narrow.value);

const main = computed(() => props.items.filter((item) => !item.atFoot));
const foot = computed(() => props.items.filter((item) => item.atFoot));
const liveLabel = computed(() => (props.paused ? 'Live updates paused' : 'Live updates on'));
</script>

<template>
  <TooltipProvider>
    <aside
      class="sticky top-0 flex h-dvh shrink-0 flex-col gap-3.5 overflow-y-auto border-r border-sidebar-border bg-sidebar py-4"
      :class="collapsed ? 'w-18 px-2.5' : 'w-55 px-3'"
    >
      <AppLogo :wordmark="!collapsed" :class="collapsed && 'justify-center'" />
      <nav aria-label="Main" class="flex flex-1 flex-col justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <SidebarRow v-for="item in main" :key="item.to" :item :collapsed />
        </div>
        <div class="flex flex-col gap-0.5">
          <SidebarRow
            v-if="!narrow"
            :item="{
              label: collapsedByUser ? 'Expand' : 'Collapse',
              icon: collapsedByUser ? ChevronRightIcon : ChevronLeftIcon,
            }"
            :collapsed
            :aria-expanded="!collapsedByUser"
            @click="collapsedByUser = !collapsedByUser"
          />
          <SidebarRow v-for="item in foot" :key="item.to" :item :collapsed />
        </div>
      </nav>
      <p
        role="status"
        class="flex items-center gap-2 px-2.5 text-xs text-faint-foreground"
        :class="collapsed && 'justify-center'"
        :title="liveLabel"
      >
        <span class="size-2 shrink-0 rounded-full" :class="paused ? 'bg-warning' : 'bg-primary'" />
        <span :class="collapsed && 'sr-only'">{{ liveLabel }}</span>
      </p>
    </aside>
  </TooltipProvider>
</template>
