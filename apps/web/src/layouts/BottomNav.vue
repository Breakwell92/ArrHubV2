<script setup lang="ts">
import { EllipsisIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import NavBadge from './NavBadge.vue';
import type { NavItem } from './useNavigation';

const props = defineProps<{ items: NavItem[] }>();

const moreOpen = shallowRef(false);
const bar = computed(() => props.items.filter((item) => item.phone === 'bar'));
const more = computed(() => props.items.filter((item) => item.phone === 'more'));
const moreBadge = computed(() => more.value.reduce((total, item) => total + item.badge, 0));
const moreActive = computed(() => more.value.some((item) => item.active));

const tabClass =
  'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50';
// As in v1, a green pill behind the icon marks the screen that is open.
const pillClass =
  'flex h-7 w-full max-w-14 items-center justify-center rounded-full transition-colors';
const activePillClass = 'bg-primary text-primary-foreground';
// In line with the end of the pill, so that a long count stays on the screen.
const badgeClass = 'absolute top-0.5 right-[max(0.125rem,calc(50%-1.75rem))] ring-2 ring-sidebar';
</script>

<template>
  <nav
    aria-label="Main"
    class="fixed inset-x-0 bottom-0 z-40 border-t border-sidebar-border bg-sidebar pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
  >
    <div class="flex h-(--nav-row-height)">
      <RouterLink
        v-for="item in bar"
        :key="item.to"
        :to="item.to"
        :aria-current="item.active ? 'page' : undefined"
        :class="[tabClass, item.active ? 'text-brand' : 'text-muted-foreground']"
      >
        <span :class="[pillClass, item.active && activePillClass]">
          <component :is="item.icon" class="size-5.5" />
        </span>
        <span class="max-w-full truncate px-0.5">{{ item.shortLabel }}</span>
        <NavBadge :count="item.badge" :class="badgeClass" />
      </RouterLink>
      <Sheet v-model:open="moreOpen">
        <SheetTrigger :class="[tabClass, moreActive ? 'text-brand' : 'text-muted-foreground']">
          <span :class="[pillClass, moreActive && activePillClass]">
            <EllipsisIcon class="size-5.5" />
          </span>
          More
          <NavBadge :count="moreBadge" :class="badgeClass" />
        </SheetTrigger>
        <SheetContent
          side="bottom"
          class="gap-0 rounded-t-xl *:data-[slot=sheet-close]:top-1.5 *:data-[slot=sheet-close]:right-1.5 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]"
        >
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
            <SheetDescription class="sr-only">The other screens</SheetDescription>
          </SheetHeader>
          <RouterLink
            v-for="item in more"
            :key="item.to"
            :to="item.to"
            :aria-current="item.active ? 'page' : undefined"
            class="mx-2 flex min-h-12 items-center gap-3 rounded-md px-3 text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            :class="item.active ? 'bg-primary/14 text-brand' : 'text-foreground hover:bg-accent'"
            @click="moreOpen = false"
          >
            <component :is="item.icon" class="size-5 shrink-0" />
            <span class="flex-1">{{ item.label }}</span>
            <NavBadge :count="item.badge" />
          </RouterLink>
        </SheetContent>
      </Sheet>
    </div>
  </nav>
</template>
