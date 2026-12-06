import React, { createContext, useContext, useEffect, useMemo } from 'react';
import type { Member } from '../types/diwaniya';
import { splitMentions } from './mentions';

/**
 * Names are shown from the live member docs by uid, never from the copy a message,
 * story, call or event saved when it was written: when the admin (or the member)
 * changes a name, it changes everywhere straight away. The saved copy is only the
 * fallback for someone who is no longer a member (deleted, or a guest).
 */
export interface MemberNames {
  /** The short name the family sees (displayName); the saved copy if the uid is not a member. */
  getFirstName: (uid: string | null | undefined, fallback?: string | null) => string;
  /** fullName when set, else the short name; the saved copy if the uid is not a member. */
  getFullName: (uid: string | null | undefined, fallback?: string | null) => string;
  /** The live member doc, if any. */
  memberOf: (uid: string | null | undefined) => Member | undefined;
  /**
   * Every name this uid has been seen with on this device (current one first).
   * Lets an old "@name" inside a message still point at (and show) the member after a rename.
   */
  aliasesOf: (uid: string) => string[];
  /** uid of a current member who has (or had) this exact name. */
  uidByName: (name: string | null | undefined) => string | undefined;
  /** People to match "@name" against: each member with every name he has had. */
  mentionPeople: (storedMentions?: string[] | null) => Array<{ uid: string; displayName: string }>;
  /** Message text with every "@old name" shown as the member's current name (for previews). */
  liveMentions: (text: string, storedMentions?: string[] | null) => string;
}

const ALIAS_KEY = 'alemara.nameAliases.v1';
const MAX_ALIASES = 8;

type AliasMap = Record<string, string[]>;

const readAliases = (): AliasMap => {
  try {
    const raw = localStorage.getItem(ALIAS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? (parsed as AliasMap) : {};
  } catch {
    return {};
  }
};

/** Module-level so every provider instance (and remount) shares one copy. */
let aliasStore: AliasMap | null = null;
const aliases = (): AliasMap => (aliasStore ??= readAliases());

/** Remember a name a uid was seen with (from a member doc or a message's saved copy). */
export function rememberName(uid: string | null | undefined, name: string | null | undefined): boolean {
  const n = (name || '').trim();
  if (!uid || !n) return false;
  const map = aliases();
  const list = map[uid] || [];
  if (list.includes(n)) return false;
  map[uid] = [n, ...list].slice(0, MAX_ALIASES);
  return true;
}

const persistAliases = () => {
  try {
    localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases()));
  } catch {
    /* storage full or blocked: aliases are a nicety */
  }
};

const fallbackText = (fallback?: string | null) => (fallback || '').trim() || 'واحد من الربع';

const build = (members: Member[]): MemberNames => {
  const byUid = new Map<string, Member>();
  members.forEach((m) => byUid.set(m.uid, m));
  const nameToUid = new Map<string, string>();
  members.forEach((m) => m.displayName && nameToUid.set(m.displayName.trim(), m.uid));

  const memberOf = (uid: string | null | undefined) => (uid ? byUid.get(uid) : undefined);
  const aliasesOf = (uid: string) => {
    const cur = byUid.get(uid)?.displayName?.trim();
    const old = aliases()[uid] || [];
    return cur ? [cur, ...old.filter((n) => n !== cur)] : old;
  };
  const getFirstName = (uid: string | null | undefined, fallback?: string | null) =>
    memberOf(uid)?.displayName?.trim() || fallbackText(fallback);
  const mentionPeople = (storedMentions?: string[] | null) => {
    const stored = (storedMentions || []).filter((uid) => byUid.has(uid));
    const out: Array<{ uid: string; displayName: string }> = [];
    const add = (uid: string, mentioned: boolean) => {
      for (const n of aliasesOf(uid)) {
        // An old name now worn by someone else only counts when the message stored the uid.
        const owner = nameToUid.get(n);
        if (owner && owner !== uid && !mentioned) continue;
        out.push({ uid, displayName: n });
      }
    };
    stored.forEach((uid) => add(uid, true));
    byUid.forEach((_m, uid) => !stored.includes(uid) && add(uid, false));
    return out;
  };
  return {
    mentionPeople,
    liveMentions: (text, storedMentions) => {
      if (!text || !text.includes('@')) return text;
      return splitMentions(text, mentionPeople(storedMentions))
        .map((p) => (p.uid ? `@${getFirstName(p.uid, p.text.slice(1))}` : p.text))
        .join('');
    },
    memberOf,
    getFirstName,
    getFullName: (uid, fallback) => {
      const m = memberOf(uid);
      return m?.fullName?.trim() || m?.displayName?.trim() || fallbackText(fallback);
    },
    aliasesOf,
    uidByName: (name) => {
      const n = (name || '').trim();
      if (!n) return undefined;
      // A current name always wins over someone's old one.
      const cur = nameToUid.get(n);
      if (cur) return cur;
      const hit = Object.entries(aliases()).find(([uid, list]) => byUid.has(uid) && list.includes(n));
      return hit?.[0];
    },
  };
};

const MemberNamesContext = createContext<MemberNames>(build([]));

/** Wrap the app once, fed by the live (onSnapshot) members list. */
export const MemberNamesProvider: React.FC<{ members: Member[]; children: React.ReactNode }> = ({
  members,
  children,
}) => {
  useEffect(() => {
    let changed = false;
    members.forEach((m) => {
      if (rememberName(m.uid, m.displayName)) changed = true;
    });
    if (changed) persistAliases();
  }, [members]);
  const value = useMemo(() => build(members), [members]);
  return <MemberNamesContext.Provider value={value}>{children}</MemberNamesContext.Provider>;
};

export const useMemberNames = () => useContext(MemberNamesContext);

/** Teach the alias map the names saved on messages (call from an effect). */
export function rememberSavedNames(entries: Array<{ uid?: string | null; name?: string | null }>) {
  let changed = false;
  for (const e of entries) if (rememberName(e.uid, e.name)) changed = true;
  if (changed) persistAliases();
  return changed;
}
