import { hubCheck } from '../realtime/hub';

/**
 * The majlis and the card table's voice: one connection per pair of people. When one loses its path
 * (weak signal, WiFi ↔ 4G) it is built again, as long as both are still inside.
 *
 * First the live line is checked: if this phone's line died too, its return takes a new seat and
 * rebuilds everything anyway. If the line is fine and the pair is still lost, the one who offers
 * (the smaller session) offers again; the other phone already rebuilds on any new offer, so older
 * copies of the app work with this too.
 */
const HEAL_MS = 2_500;
const LINE_CHECK_MS = 3_500;
/** A connection that never came up (its offer or answer was lost on the way). */
const FIRST_TRY_MS = 15_000;

export function watchPair(pc: RTCPeerConnection, iOffer: boolean, rebuild: () => void) {
  let timer = 0;
  const up = () => pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';
  const gone = () => pc.signalingState === 'closed';
  const later = (ms: number, fn: () => void) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fn, ms);
  };
  const lost = () => {
    if (gone() || up()) return;
    hubCheck();
    later(LINE_CHECK_MS, () => {
      if (iOffer && !gone() && !up()) rebuild();
    });
  };
  pc.addEventListener('iceconnectionstatechange', () => {
    const st = pc.iceConnectionState;
    if (up() || st === 'closed') window.clearTimeout(timer);
    else if (st === 'failed') lost();
    else if (st === 'disconnected') later(HEAL_MS, lost);
  });
  later(FIRST_TRY_MS, lost);
}
