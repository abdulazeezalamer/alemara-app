import { useEffect, useState } from 'react';
import { collection, doc, increment, limit, onSnapshot, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';

/**
 * One doc per (game, member): gameStats/{gameId}_{uid}
 * { gameId, uid, points, wins, plays, updatedAt }.
 * Each member writes only his own line; every approved member reads them all
 * (the family is small, so the whole collection is read and ranked here).
 */
export interface GameStat {
  gameId: string;
  uid: string;
  points: number;
  wins: number;
  plays: number;
}

/** Games shown on «لوحة الأبطال», in order (new games just add a line). */
export const CHAMPION_GAMES: Array<{ id: string; title: string; emoji: string }> = [
  { id: 'plot4', title: 'Plot4', emoji: '🟥' },
  { id: 'colorize', title: 'Colorize', emoji: '🔵' },
  { id: 'arcane', title: 'Arcane Decks', emoji: '🃏' },
  { id: 'se2d', title: 'SE2D', emoji: '🪙' },
  { id: 'quiz', title: 'ألغاز وأمثال', emoji: '🧠' },
  { id: 'xo', title: 'إكس أو', emoji: '❌' },
  { id: 'memory', title: 'ذاكرة الديوانية', emoji: '🃏' },
];

/** The most points one round may add (the rules check the same number). */
export const MAX_POINTS_PER_ROUND = 20;

/** Adds one finished round to the member's line for this game. Silent on failure. */
export async function recordGameResult(
  uid: string | null | undefined,
  gameId: string,
  result: { points: number; win: boolean }
): Promise<void> {
  if (!uid || !/^[a-z0-9]{1,24}$/.test(gameId)) return;
  const points = Math.max(0, Math.min(MAX_POINTS_PER_ROUND, Math.round(result.points)));
  try {
    await setDoc(
      doc(db, 'gameStats', `${gameId}_${uid}`),
      {
        gameId,
        uid,
        points: increment(points),
        wins: increment(result.win ? 1 : 0),
        plays: increment(1),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Offline or not allowed: the round still counts on screen.
  }
}

/** Every line of gameStats, live. */
export function useGameStats(enabled: boolean): { stats: GameStat[]; loaded: boolean } {
  const [stats, setStats] = useState<GameStat[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const unsub = onSnapshot(
      query(collection(db, 'gameStats'), limit(500)),
      (snap) => {
        setStats(
          snap.docs
            .map((d) => d.data() as Partial<GameStat>)
            .filter((s): s is GameStat => typeof s.gameId === 'string' && typeof s.uid === 'string')
            .map((s) => ({
              gameId: s.gameId,
              uid: s.uid,
              points: Number(s.points) || 0,
              wins: Number(s.wins) || 0,
              plays: Number(s.plays) || 0,
            }))
        );
        setLoaded(true);
      },
      () => setLoaded(true)
    );
    return unsub;
  }, [enabled]);
  return { stats, loaded };
}

/** One game's players, best first (points, then wins, then fewer plays). */
export function rankGame(stats: GameStat[], gameId: string): GameStat[] {
  return stats
    .filter((s) => s.gameId === gameId && s.plays > 0)
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.plays - b.plays);
}
