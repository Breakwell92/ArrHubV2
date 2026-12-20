<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import NavBadge from './NavBadge.vue';
import type { NavItem } from './useNavigation';

defineOptions({ inheritAttrs: false });

/** A link if the item has `to`, and a button if not. */
defineProps<{
  item: Pick<NavItem, 'label' | 'icon'> & Partial<NavItem>;
  collapsed: boolean;
}>();
</script>

<template>
  <Tooltip :disabled="!collapsed">
    <TooltipTrigger as-child>
      <component
        :is="item.to === undefined ? 'button' : RouterLink"
        v-bind="item.to === undefined ? { type: 'button', ...$attrs } : { to: item.to, ...$attrs }"
        :aria-current="item.active ? 'page' : undefined"
        class="relative flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
        :class="[
          item.active ? 'bg-primary/14 text-brand' : 'text-muted-foreground hover:bg-accent',
          collapsed && 'justify-center',
        ]"
      >
        <component :is="item.icon" class="size-4.5 shrink-0" />
        <span :class="collapsed ? 'sr-only' : 'flex-1 truncate text-left'">{{ item.label }}</span>
        <NavBadge :count="item.badge ?? 0" :class="collapsed && 'absolute top-0 right-1'" />
      </component>
    </TooltipTrigger>
    <TooltipContent side="right" :side-offset="6">{{ item.label }}</TooltipContent>
  </Tooltip>
</template>
