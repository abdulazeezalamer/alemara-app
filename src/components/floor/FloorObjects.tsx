import React from 'react';
import type { FamilyEvent, JamiaCollection, Member } from '../../types/diwaniya';
import { DiwaniyaFloor } from './DiwaniyaFloor';
import { DhikrLine } from './DhikrLine';
import { WeatherWindow } from './WeatherWindow';
import { PrayerBoard } from './PrayerBoard';
import { AdhanNotifySettings } from './AdhanSettings';
import { HijriOffsetSettings } from './HijriOffsetSettings';
import { EventInvite } from './EventInvite';
import { NoticeBoard } from './NoticeBoard';
import { JamiaChest } from './JamiaChest';
import { RadioObject } from './RadioObject';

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
  /** Lights off: the floor's objects stay above the dark, readable. */
  raised?: boolean;
}

/**
 * Everything on the majlis floor (and the weather at the window). Each object is its own
 * component, so any of them can later be swapped for a picture.
 */
export const FloorObjects: React.FC<FloorObjectsProps> = ({
  roomShiftPx,
  raised,
  isGuest,
  isAdmin,
  currentUid,
  events,
  collections,
  members,
  onOpenEvent,
  onCreateEvent,
  onNavigateJamia,
}) => (
  <DiwaniyaFloor
    remeasureKey={roomShiftPx}
    raised={raised}
    render={(b, roomW) => (
      <>
        <WeatherWindow roomW={roomW} />
        {b.prayer && (
          <PrayerBoard
            box={b.prayer}
            canRead={!isGuest}
            sheetExtra={
              !isGuest && currentUid ? (
                <>
                  <AdhanNotifySettings uid={currentUid} compact />
                  {isAdmin && <HijriOffsetSettings />}
                </>
              ) : undefined
            }
          />
        )}
        {b.dhikr && <DhikrLine box={b.dhikr} />}
        {!isGuest && b.jamia && (
          <JamiaChest box={b.jamia} collections={collections} members={members} currentUid={currentUid} onOpen={onNavigateJamia} />
        )}
        {!isGuest && b.notice && <NoticeBoard box={b.notice} currentUid={currentUid} isAdmin={isAdmin} />}
        {!isGuest && b.radio && <RadioObject box={b.radio} />}
        {!isGuest && b.event && (
          <EventInvite box={b.event} events={events} onOpenEvent={onOpenEvent} onCreateEvent={onCreateEvent} />
        )}
      </>
    )}
  />
);
