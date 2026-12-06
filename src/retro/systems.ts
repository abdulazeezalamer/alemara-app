/**
 * The consoles «الألعاب الفردية» can play, how EmulatorJS runs each one, how libretro
 * names it (database + thumbnails), and the buttons its pad has.
 *
 * RetroPad indexes (EmulatorJS simulateInput): 0 B, 1 Y, 2 Select, 3 Start, 4 Up, 5 Down,
 * 6 Left, 7 Right, 8 A, 9 X, 10 L, 11 R.
 */

export type SystemId = 'md' | 'sms' | 'gg' | 'nes' | 'snes' | 'gb' | 'gbc' | 'gba';
export type Brand = 'sega' | 'nintendo';

export const RP = {
  B: 0,
  Y: 1,
  SELECT: 2,
  START: 3,
  UP: 4,
  DOWN: 5,
  LEFT: 6,
  RIGHT: 7,
  A: 8,
  X: 9,
  L: 10,
  R: 11,
} as const;

export interface PadButton {
  /** RetroPad index sent to the core. */
  index: number;
  /** What the console calls it. */
  label: string;
}

export interface SystemDef {
  id: SystemId;
  brand: Brand;
  /** Arabic name on the shelf. */
  name: string;
  /** Short Latin badge drawn on the default cover. */
  badge: string;
  /** EmulatorJS EJS_core. */
  ejsCore: string;
  /** The libretro core it must run on. */
  core: 'genesis_plus_gx' | 'fceumm' | 'snes9x' | 'gambatte' | 'mgba';
  /** libretro-database / thumbnails folder name. */
  libretro: string;
  exts: string[];
  /** Box width / height (the real box shape on the shelf). */
  boxAspect: number;
  /** Screen width / height. */
  screenAspect: number;
  color: string;
  /** Face buttons, laid out right-to-left like on the pad (last = outermost right). */
  face: PadButton[];
  shoulders?: [PadButton, PadButton];
  start?: PadButton;
  select?: PadButton;
}

const A = (label = 'A'): PadButton => ({ index: RP.A, label });
const B = (label = 'B'): PadButton => ({ index: RP.B, label });

export const SEGA_BLUE = '#1554C0';
export const NINTENDO_RED = '#D0141E';

export const SYSTEMS: Record<SystemId, SystemDef> = {
  md: {
    id: 'md',
    brand: 'sega',
    name: 'ميغا درايف',
    badge: 'MEGA DRIVE',
    ejsCore: 'segaMD',
    core: 'genesis_plus_gx',
    libretro: 'Sega - Mega Drive - Genesis',
    exts: ['md', 'gen', 'smd', 'bin'],
    boxAspect: 0.71,
    screenAspect: 320 / 224,
    color: SEGA_BLUE,
    // Genesis Plus GX: RetroPad Y = A, B = B, A = C.
    face: [
      { index: RP.Y, label: 'A' },
      { index: RP.B, label: 'B' },
      { index: RP.A, label: 'C' },
    ],
    start: { index: RP.START, label: 'START' },
  },
  sms: {
    id: 'sms',
    brand: 'sega',
    name: 'ماستر سيستم',
    badge: 'MASTER SYSTEM',
    ejsCore: 'segaMS',
    core: 'genesis_plus_gx',
    libretro: 'Sega - Master System - Mark III',
    exts: ['sms'],
    boxAspect: 0.71,
    screenAspect: 256 / 192,
    color: SEGA_BLUE,
    face: [B('1'), A('2')],
    start: { index: RP.START, label: 'PAUSE' },
  },
  gg: {
    id: 'gg',
    brand: 'sega',
    name: 'قيم قير',
    badge: 'GAME GEAR',
    ejsCore: 'segaGG',
    core: 'genesis_plus_gx',
    libretro: 'Sega - Game Gear',
    exts: ['gg'],
    boxAspect: 0.71,
    screenAspect: 160 / 144,
    color: SEGA_BLUE,
    face: [B('1'), A('2')],
    start: { index: RP.START, label: 'START' },
  },
  nes: {
    id: 'nes',
    brand: 'nintendo',
    name: 'نينتندو NES',
    badge: 'NES',
    ejsCore: 'nes',
    core: 'fceumm',
    libretro: 'Nintendo - Nintendo Entertainment System',
    exts: ['nes'],
    boxAspect: 0.73,
    screenAspect: 256 / 240,
    color: NINTENDO_RED,
    face: [B(), A()],
    start: { index: RP.START, label: 'START' },
    select: { index: RP.SELECT, label: 'SELECT' },
  },
  snes: {
    id: 'snes',
    brand: 'nintendo',
    name: 'سوبر نينتندو',
    badge: 'SUPER NES',
    ejsCore: 'snes',
    core: 'snes9x',
    libretro: 'Nintendo - Super Nintendo Entertainment System',
    exts: ['sfc', 'smc'],
    boxAspect: 1.38,
    screenAspect: 256 / 224,
    color: NINTENDO_RED,
    face: [
      { index: RP.Y, label: 'Y' },
      { index: RP.X, label: 'X' },
      { index: RP.B, label: 'B' },
      { index: RP.A, label: 'A' },
    ],
    shoulders: [
      { index: RP.L, label: 'L' },
      { index: RP.R, label: 'R' },
    ],
    start: { index: RP.START, label: 'START' },
    select: { index: RP.SELECT, label: 'SELECT' },
  },
  gb: {
    id: 'gb',
    brand: 'nintendo',
    name: 'قيم بوي',
    badge: 'GAME BOY',
    ejsCore: 'gb',
    core: 'gambatte',
    libretro: 'Nintendo - Game Boy',
    exts: ['gb'],
    boxAspect: 0.96,
    screenAspect: 160 / 144,
    color: NINTENDO_RED,
    face: [B(), A()],
    start: { index: RP.START, label: 'START' },
    select: { index: RP.SELECT, label: 'SELECT' },
  },
  gbc: {
    id: 'gbc',
    brand: 'nintendo',
    name: 'قيم بوي كلر',
    badge: 'GAME BOY COLOR',
    ejsCore: 'gb',
    core: 'gambatte',
    libretro: 'Nintendo - Game Boy Color',
    exts: ['gbc'],
    boxAspect: 0.96,
    screenAspect: 160 / 144,
    color: NINTENDO_RED,
    face: [B(), A()],
    start: { index: RP.START, label: 'START' },
    select: { index: RP.SELECT, label: 'SELECT' },
  },
  gba: {
    id: 'gba',
    brand: 'nintendo',
    name: 'قيم بوي أدفانس',
    badge: 'GBA',
    ejsCore: 'gba',
    core: 'mgba',
    libretro: 'Nintendo - Game Boy Advance',
    exts: ['gba'],
    boxAspect: 1.0,
    screenAspect: 240 / 160,
    color: NINTENDO_RED,
    face: [B(), A()],
    shoulders: [
      { index: RP.L, label: 'L' },
      { index: RP.R, label: 'R' },
    ],
    start: { index: RP.START, label: 'START' },
    select: { index: RP.SELECT, label: 'SELECT' },
  },
};

/** Shelf order: Sega first, then Nintendo. */
export const SYSTEM_ORDER: SystemId[] = ['md', 'sms', 'gg', 'nes', 'snes', 'gb', 'gbc', 'gba'];

export const isSystemId = (v: unknown): v is SystemId => typeof v === 'string' && v in SYSTEMS;

/** Lower-case extension without the dot. */
export const extOf = (name: string) => {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
};

export function systemForExt(ext: string): SystemId | null {
  const e = ext.toLowerCase();
  for (const id of SYSTEM_ORDER) if (SYSTEMS[id].exts.includes(e)) return id;
  return null;
}

/** Every extension the picker accepts. */
export const ACCEPTED_EXTS = ['zip', ...new Set(SYSTEM_ORDER.flatMap((id) => SYSTEMS[id].exts))];

/** iOS 18.2 and 18.3 broke WebAssembly emulators; 18.4 fixed it. */
export function isBrokenIOS(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  // iPadOS asks for the desktop site: a "Macintosh" with a touch screen.
  const iPadDesktop = /Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
  const m = /(?:iPhone|iPad|iPod).*OS (\d+)_(\d+)/.exec(ua) || (iPadDesktop ? /Version\/(\d+)\.(\d+)/.exec(ua) : null);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major === 18 && (minor === 2 || minor === 3);
}
