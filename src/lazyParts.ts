import { lazyWithPreload } from './utils/lazyChunk';

/** The parts loaded only when opened (see utils/lazyChunk.tsx). App preloads them quietly after it opens. */
export const MapViewLazy = lazyWithPreload(() => import('./components/MapView'));
export const RetroLauncherLazy = lazyWithPreload(() => import('./retro/RetroLauncher'));
export const LocationPickerSheetLazy = lazyWithPreload(() => import('./components/LocationPickerSheet'));
