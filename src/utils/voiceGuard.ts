/**
 * Keeps a voice note honest when the phone's screen goes off.
 * iPhones freeze the app (and the mic) once the screen locks, while a clock-based counter keeps
 * going, so the note used to be sent cut short with a wrong length.
 */

/** Holds the screen on until the returned function is called. Phones without it just carry on. */
export function keepScreenOn(): () => void {
  let done = false;
  let lock: WakeLockSentinel | null = null;
  try {
    void navigator.wakeLock
      ?.request('screen')
      .then((l) => {
        if (done) void l.release().catch(() => {});
        else lock = l;
      })
      .catch(() => {
        // refused (battery saver, old iPhone): the recording is still saved if the screen goes off
      });
  } catch {
    // not supported
  }
  return () => {
    done = true;
    void lock?.release().catch(() => {});
    lock = null;
  };
}

/** The real length of a recording, read from its sound (0 when the phone can't read it). */
export async function soundSeconds(blob: Blob): Promise<number> {
  try {
    const ctx = new OfflineAudioContext(1, 1, 22050);
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    return Number.isFinite(audio.duration) ? audio.duration : 0;
  } catch {
    return 0;
  }
}

/** A recording the phone stopped by itself: kept until its owner sends or deletes it. */
export interface CutVoice {
  uid: string;
  threadId: string;
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

// Outside the component, so leaving the chat tab and coming back doesn't lose it.
let kept: CutVoice | null = null;
export const keptCutVoice = () => kept;
export const keepCutVoice = (v: CutVoice | null) => {
  kept = v;
};
