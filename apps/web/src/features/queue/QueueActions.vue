<script setup lang="ts">
import type { QueueItem } from '@arrhub/contracts';
import { BanIcon, EllipsisVerticalIcon, RefreshCwIcon, SearchIcon, Trash2Icon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type QueueAction, queueActions } from './status';

/** The menu of what can be done with a download. Each choice that deletes something asks first. */
defineProps<{ item: QueueItem }>();
const emit = defineEmits<{ choose: [action: QueueAction] }>();

const icons = { remove: Trash2Icon, blocklist: BanIcon, searchAgain: RefreshCwIcon };
const order: QueueAction[] = ['remove', 'blocklist', 'searchAgain'];
const itemClass = 'min-h-11 md:min-h-8';
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="ghost"
        size="icon"
        class="pointer-coarse:size-11"
        :aria-label="`Actions for ${item.torrentName}`"
      >
        <EllipsisVerticalIcon />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-60">
      <DropdownMenuItem
        v-for="action in order"
        :key="action"
        :class="itemClass"
        :variant="action === 'searchAgain' ? 'default' : 'destructive'"
        @select="emit('choose', action)"
      >
        <component :is="icons[action]" />
        {{ queueActions[action].menu }}…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem as-child :class="itemClass">
        <RouterLink :to="{ path: '/search', query: { titleId: item.titleId } }">
          <SearchIcon />
          Pick a release yourself
        </RouterLink>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
