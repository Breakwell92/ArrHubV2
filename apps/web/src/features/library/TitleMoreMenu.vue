<script setup lang="ts">
import { EllipsisVerticalIcon, Trash2Icon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** The title's rarer actions, kept out of the way behind one button. */
const emit = defineEmits<{ remove: [] }>();
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="ghost"
        size="icon"
        class="-mr-2.5 size-11 text-muted-foreground md:size-9"
        aria-label="More actions"
        title="More actions"
      >
        <EllipsisVerticalIcon />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem variant="destructive" class="min-h-11 md:min-h-8" @select="emit('remove')">
        <Trash2Icon />
        Remove from library
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
