/**
 * Where a call's voice comes out: the loudspeaker («خارجي») or the earpiece («أذن»).
 *
 * A web page can't pick the earpiece the way a native app does, so it's best effort per phone:
 *  - iPhone: Safari's audioSession. 'play-and-record' is the phone-call mode (the system sends the
 *    voice to the earpiece); 'auto' gives the browser's normal route back (what calls always did).
 *  - Android (Chrome): setSinkId on the call's audio element, if Chrome lists an earpiece output.
 *  - Neither works: the voice is only made quieter, so the button still does something you can hear.
 * What actually happened is returned, so the screen can say it plainly.
 */
export type CallRoute = 'loud' | 'ear';
export type RouteResult = 'switched' | 'quieter' | 'loud';

type SinkEl = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
type Session = { type: string };

const session = (): Session | null => {
  try {
    return (navigator as Navigator & { audioSession?: Session }).audioSession || null;
  } catch {
    return null;
  }
};

const QUIET_VOLUME = 0.4;

export async function applyCallRoute(el: HTMLMediaElement | null, route: CallRoute): Promise<RouteResult> {
  const s = session();
  if (s) {
    try {
      s.type = route === 'ear' ? 'play-and-record' : 'auto';
      if (el) el.volume = 1;
      return route === 'ear' ? 'switched' : 'loud';
    } catch {
      // fall through to the other ways
    }
  }
  if (!el) return route === 'ear' ? 'quieter' : 'loud';
  const sink = el as SinkEl;
  if (typeof sink.setSinkId === 'function' && navigator.mediaDevices?.enumerateDevices) {
    try {
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
      const earpiece = outs.find((d) => /earpiece|receiver|handset/i.test(d.label));
      const speaker = outs.find((d) => /speaker/i.test(d.label)) || outs.find((d) => d.deviceId === 'default');
      const target = route === 'ear' ? earpiece : speaker;
      if (target) {
        await sink.setSinkId(target.deviceId);
        el.volume = 1;
        return route === 'ear' ? 'switched' : 'loud';
      }
    } catch {
      // no luck: volume below
    }
  }
  el.volume = route === 'ear' ? QUIET_VOLUME : 1;
  return route === 'ear' ? 'quieter' : 'loud';
}

/** Back to the browser's own route (call over), so games and voice notes behave as before. */
export function resetCallRoute(el?: HTMLMediaElement | null) {
  const s = session();
  try {
    if (s) s.type = 'auto';
  } catch {
    // ignore
  }
  const sink = el as SinkEl | null | undefined;
  if (sink && typeof sink.setSinkId === 'function') void sink.setSinkId('').catch(() => {});
}
