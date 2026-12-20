<script setup lang="ts">
import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { accentPresets, themeModes, useTheme } from '@/theme/theme';

const { mode, accent, setMode, setAccent } = useTheme();

const modeDetails = {
  light: { label: 'Light', icon: SunIcon },
  dark: { label: 'Dark', icon: MoonIcon },
  system: { label: 'System', icon: MonitorIcon },
};
const modes = themeModes.map((value) => ({ value, ...modeDetails[value] }));

const isCustom = computed(() => accentPresets.every((preset) => preset.value !== accent.value));

// Pressing the one that is on gives undefined, which changes nothing.
const chooseMode = (value: unknown) => {
  const chosen = themeModes.find((known) => known === value);
  if (chosen) setMode(chosen);
};
const chooseAccent = (value: unknown) => {
  if (typeof value === 'string') setAccent(value);
};

const labelClass = 'text-xs font-bold tracking-wider text-faint-foreground uppercase';
const swatchClass = 'size-6.5 rounded-full';
const chosenClass = 'ring-2 ring-foreground ring-offset-2 ring-offset-card';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Appearance</h2></CardTitle>
      <CardDescription>Theme and accent colour for ArrHub on this device.</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-5">
      <div class="flex flex-col gap-2.5">
        <h3 id="theme-label" :class="labelClass">Theme</h3>
        <ToggleGroup
          type="single"
          variant="outline"
          :spacing="2"
          :model-value="mode"
          aria-labelledby="theme-label"
          @update:model-value="chooseMode"
        >
          <ToggleGroupItem
            v-for="{ value, label, icon } in modes"
            :key="value"
            :value
            class="px-3 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand"
          >
            <component :is="icon" data-icon="inline-start" />
            {{ label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div class="flex flex-col gap-1">
        <h3 id="accent-label" :class="labelClass">Accent colour</h3>
        <div class="-ml-2 flex items-center">
          <ToggleGroup
            type="single"
            :model-value="accent"
            :spacing="1"
            aria-labelledby="accent-label"
            class="gap-0"
            @update:model-value="chooseAccent"
          >
            <ToggleGroupItem
              v-for="{ name, value } in accentPresets"
              :key="value"
              :value
              :aria-label="name"
              class="size-11 bg-transparent p-0 hover:bg-transparent data-[state=on]:bg-transparent"
            >
              <span
                :class="[swatchClass, accent === value && chosenClass]"
                :style="{ backgroundColor: value }"
              />
            </ToggleGroupItem>
          </ToggleGroup>
          <label
            class="relative flex size-11 cursor-pointer items-center justify-center rounded-md has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          >
            <span
              class="bg-conic/longer from-red-500 to-red-500"
              :class="[swatchClass, isCustom && chosenClass]"
            />
            <input
              type="color"
              aria-label="Custom colour"
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              :value="accent"
              @input="chooseAccent(($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
