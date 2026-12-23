<script setup lang="ts">
import { TriangleAlertIcon } from '@lucide/vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Shown where an Android game is chosen or saved, as APKs from trackers often carry malware. */
</script>

<template>
  <Alert role="note">
    <TriangleAlertIcon />
    <AlertTitle>Check Android games before you install them</AlertTitle>
    <AlertDescription>
      APK files from public trackers can carry malware, and ArrHub doesn't scan them. Scan the file
      first, and stop if a game asks for permissions it shouldn't need.
    </AlertDescription>
  </Alert>
</template>
