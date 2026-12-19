import { lazyWithPreload } from './utils/lazyChunk';

/** The parts loaded only when opened (see utils/lazyChunk.tsx). App preloads them quietly after it opens. */
export const MapViewLazy = lazyWithPreload(() => import('./components/MapView'));
export const RetroLauncherLazy = lazyWithPreload(() => import('./retro/RetroLauncher'));
export const LocationPickerSheetLazy = lazyWithPreload(() => import('./components/LocationPickerSheet'));

// 14 Dec 2026: tabs and sheets that aren't needed when the app opens (smaller first load).
export const GamesViewLazy = lazyWithPreload(() => import('./components/GamesView').then((m) => ({ default: m.GamesView })));
export const EventsViewLazy = lazyWithPreload(() => import('./components/EventsView').then((m) => ({ default: m.EventsView })));
export const JamiaViewLazy = lazyWithPreload(() => import('./components/JamiaView').then((m) => ({ default: m.JamiaView })));
export const AdminPanelLazy = lazyWithPreload(() => import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel })));
export const MemoryWallLazy = lazyWithPreload(() => import('./components/MemoryWall').then((m) => ({ default: m.MemoryWall })));
export const FamilyTreeViewLazy = lazyWithPreload(() => import('./family/FamilyTreeView').then((m) => ({ default: m.FamilyTreeView })));
