import React, { createContext, useContext, useMemo } from 'react';
import { CharacterId, DIWANIYA_CHARACTERS, Member } from '../types/diwaniya';

/**
 * Which approved member sits on which character seat in the diwaniya.
 * A member claims a seat by having avatarKey `char:<id>`; the azeez (sadr) seat
 * falls back to the sadr_admin when nobody has claimed it explicitly.
 */
export function buildMemberByCharacterId(members: Member[]): Map<CharacterId, Member> {
  const approved = members
    .filter((m) => m.approvalStatus === 'approved')
    .sort((a, b) => a.seatOrder - b.seatOrder);
  const map = new Map<CharacterId, Member>();
  const claimedUids = new Set<string>();

  for (const char of DIWANIYA_CHARACTERS) {
    const match = approved.find((m) => m.avatarKey === `char:${char.id}`);
    if (match) {
      map.set(char.id, match);
      claimedUids.add(match.uid);
    }
  }

  if (!map.has('azeez')) {
    const sadr = approved.find((m) => m.seatRole === 'sadr_admin' && !claimedUids.has(m.uid));
    if (sadr) map.set('azeez', sadr);
  }

  return map;
}

/** uid -> character id the member is seated on. */
export function buildSeatByUid(seatMap: Map<CharacterId, Member>): Map<string, CharacterId> {
  const byUid = new Map<string, CharacterId>();
  seatMap.forEach((m, charId) => byUid.set(m.uid, charId));
  return byUid;
}

export type AvatarResolver = (uid: string | null | undefined, fallbackKey?: string | null) => string;

const AvatarResolverContext = createContext<AvatarResolver>(
  (_uid, fallbackKey) => fallbackKey || 'svg:5'
);

/**
 * The single source of truth for a member's picture: the character he is seated on,
 * otherwise his own avatarKey.
 */
export const AvatarResolverProvider: React.FC<{ members: Member[]; children: React.ReactNode }> = ({
  members,
  children,
}) => {
  const resolver = useMemo<AvatarResolver>(() => {
    const seatByUid = buildSeatByUid(buildMemberByCharacterId(members));
    return (uid, fallbackKey) => {
      const seat = uid ? seatByUid.get(uid) : undefined;
      if (seat) return `char:${seat}`;
      return fallbackKey || 'svg:5';
    };
  }, [members]);
  return <AvatarResolverContext.Provider value={resolver}>{children}</AvatarResolverContext.Provider>;
};

export const useAvatarResolver = () => useContext(AvatarResolverContext);
