/**
 * iPhone: when the ring/silent switch is on silent, Safari mutes Web Audio (game sounds)
 * but not media. Calling this from a tap tells iOS this is "playback" (like a video), so the
 * games are heard even on silent. Safe no-op elsewhere.
 */
let silentEl: HTMLAudioElement | null = null;

function silentWavUrl(): string {
  // 0.5 s of silence, 8 kHz mono 8-bit.
  const n = 4000;
  const buf = new Uint8Array(44 + n);
  const dv = new DataView(buf.buffer);
  const w = (o: number, s: string) => [...s].forEach((ch, i) => dv.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 36 + n, true);
  w(8, 'WAVEfmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, 8000, true);
  dv.setUint32(28, 8000, true);
  dv.setUint16(32, 1, true);
  dv.setUint16(34, 8, true);
  w(36, 'data');
  dv.setUint32(40, n, true);
  buf.fill(128, 44);
  let bin = '';
  buf.forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/** صوت الطاولة شغال: 'playback' يوقف المايك بالآيفون، فما نغيّر نوع الجلسة وقتها */
let voiceOn = false;
export function setVoiceActive(on: boolean) {
  voiceOn = on;
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    // 'auto' = الصوت من السماعة الخارجية والمايك شغال (نفس «خارجي» بالمكالمات)
    if (nav.audioSession) nav.audioSession.type = 'auto';
  } catch {
    /* older iOS */
  }
}

export function playThroughSilentSwitch() {
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession && !voiceOn) nav.audioSession.type = 'playback';
  } catch {
    /* older iOS */
  }
  try {
    if (!silentEl) {
      silentEl = document.createElement('audio');
      silentEl.setAttribute('x-webkit-airplay', 'deny');
      silentEl.preload = 'auto';
      silentEl.loop = true;
      silentEl.src = silentWavUrl();
    }
    if (silentEl.paused) void silentEl.play().catch(() => {});
  } catch {
    /* ignore */
  }
}
