import { useCallback, useEffect, useState } from 'react';
import { displayName, identifyRom } from './identify';
import { readRomFile, titleFromFileName } from './romFile';
import { addGame, latestSaves, listGames, newGameId, onShelfChange, type RetroGame, type RetroSave } from './romStore';

/** The member's shelf (this phone), and the newest save of each game. */
export function useShelf() {
  const [games, setGames] = useState<RetroGame[]>([]);
  const [saves, setSaves] = useState<Map<string, RetroSave>>(new Map());
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [g, s] = await Promise.all([listGames(), latestSaves()]);
      setGames(g);
      setSaves(s);
    } catch {
      /* private mode without IndexedDB: an empty shelf */
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void reload();
    return onShelfChange(() => void reload());
  }, [reload]);

  return { games, saves, loaded, reload };
}

export interface AddResult {
  added: RetroGame[];
  errors: string[];
}

/**
 * Adds picked files to the shelf: reads (unzips), identifies from the CRC, keeps the
 * file on this phone only. A game already on the shelf (same CRC) is skipped.
 */
export async function addFilesToShelf(
  files: File[],
  existing: RetroGame[],
  onStep?: (text: string) => void
): Promise<AddResult> {
  const added: RetroGame[] = [];
  const errors: string[] = [];
  const known = new Set(existing.filter((g) => !g.sharedId).map((g) => `${g.system}:${g.crc}`));
  for (const [i, file] of files.entries()) {
    onStep?.(files.length > 1 ? `يتعرف على ${i + 1} من ${files.length}...` : 'يتعرف على اللعبة...');
    try {
      const rom = await readRomFile(file);
      const who = await identifyRom(rom.system, rom.bytes).catch(() => null);
      const system = who?.system ?? rom.system;
      const crc = who?.crc ?? '';
      if (crc && known.has(`${system}:${crc}`)) {
        errors.push(`${file.name}: موجودة عندك من قبل.`);
        continue;
      }
      const g: RetroGame = {
        id: newGameId(),
        system,
        title: who?.officialName ? displayName(who.officialName) : titleFromFileName(rom.fileName),
        fileName: rom.fileName,
        crc,
        size: rom.bytes.length,
        officialName: who?.officialName,
        year: who?.year,
        addedAt: Date.now(),
        plays: 0,
      };
      await addGame(g, new Blob([rom.bytes]));
      known.add(`${system}:${crc}`);
      added.push(g);
    } catch (e) {
      errors.push(`${file.name}: ${(e as Error).message || 'ما انضافت'}`);
    }
  }
  return { added, errors };
}
