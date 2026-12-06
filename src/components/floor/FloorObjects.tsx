import React from 'react';
import type { FamilyEvent, JamiaCollection, Member } from '../../types/diwaniya';
import { DiwaniyaFloor } from './DiwaniyaFloor';
import { DhikrLine } from './DhikrLine';
import { WeatherWindow } from './WeatherWindow';

export interface FloorObjectsProps {
  currentUid: string;
  currentMember: Member | null;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  events: FamilyEvent[];
  collections: JamiaCollection[];
  onOpenEvent: (eventId: string | null) => void;
  onCreateEvent: () => void;
  onNavigateJamia: () => void;
  /** The room's vertical shift (stories strip): the floor is measured again when it moves. */
  roomShiftPx: number;
}

/**
 * Everything on the majlis floor (and the weather at the window). Each object is its own
 * component, so any of them can later be swapped for a picture.
 */
export const FloorObjects: React.FC<FloorObjectsProps> = ({ roomShiftPx }) => (
  <DiwaniyaFloor
    remeasureKey={roomShiftPx}
    render={(b, roomW) => (
      <>
        <WeatherWindow roomW={roomW} />
        {b.dhikr && <DhikrLine box={b.dhikr} />}
      </>
    )}
  />
);
