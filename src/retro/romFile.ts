import { extOf, systemForExt, type SystemId } from './systems';

export interface RomFile {
  system: SystemId;
  /** The ROM's own name (inside the zip, when zipped). */
  fileName: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Biggest ROM we take (GBA carts top out at 32 MB). */
export const MAX_ROM_BYTES = 34 * 1024 * 1024;

/**
 * Works out the console from the extension; a .zip is opened here in the browser
 * (fflate) and the first ROM inside is used. Throws an Arabic message when it can't.
 */
export async function readRomFile(file: Blob & { name: string }): Promise<RomFile> {
  if (file.size > MAX_ROM_BYTES * 2) throw new Error('الملف كبير حيل، ما يصير لعبة من هالأجهزة.');
  const ext = extOf(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (ext === 'zip' || (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    const { unzipSync } = await import('fflate');
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, {
        filter: (f) => !f.name.endsWith('/') && !!systemForExt(extOf(f.name)) && f.originalSize <= MAX_ROM_BYTES,
      });
    } catch {
      throw new Error('ما قدرت أفك ملف الـ zip.');
    }
    const names = Object.keys(entries).sort((a, b) => entries[b].length - entries[a].length);
    // A real cart extension beats ".bin" (often a readme or a BIOS next to the game).
    const best = names.find((n) => extOf(n) !== 'bin') || names[0];
    if (!best) throw new Error('ما لقيت داخل الـ zip لعبة أعرفها.');
    const base = best.split('/').pop() || best;
    return { system: systemForExt(extOf(best))!, fileName: base, bytes: entries[best] as Uint8Array<ArrayBuffer> };
  }
  const system = systemForExt(ext);
  if (!system) throw new Error(`ما أعرف ملفات ‎.${ext || '؟'}‎ — جرّب ألعاب سيجا أو نينتندو.`);
  if (bytes.length > MAX_ROM_BYTES) throw new Error('الملف كبير حيل.');
  return { system, fileName: file.name, bytes };
}

/** Name for the shelf from a file name: no extension, no "(USA)" tags, no underscores. */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ');
  const clean = base.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+/g, ' ').trim();
  return (clean || base || 'لعبة').slice(0, 80);
}
