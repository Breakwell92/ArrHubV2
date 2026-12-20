import type { Feature } from './feature';

const features = Object.values(
  import.meta.glob<Feature>('../features/**/feature.ts', { eager: true, import: 'default' }),
);

const byOrder = (left: { order: number }, right: { order: number }) => left.order - right.order;

export const featureRoutes = features.flatMap((feature) => feature.routes ?? []);
export const publicRoutes = features.flatMap((feature) => feature.publicRoutes ?? []);
export const navEntries = features.flatMap((feature) => feature.nav ?? []).sort(byOrder);
export const settingsSections = features.flatMap((feature) => feature.settings ?? []).sort(byOrder);
