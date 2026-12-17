import { ac, gameSoundDuck } from '../plot4/sfx';

/**
 * أصوات الهاند المسجلة (عزيز بـ ElevenLabs، صوت «Najdi Diwaniya Cousin»): `public/hand/voice/*.m4a`.
 * تنسكّر مع زر صوت اللعبة (`ac()`)، وتخف وقت كلام الربع بالمايك (`gameSoundDuck`).
 */
export type VoiceLine = 'turn' | 'radh' | 'salam' | 'hurry' | 'okhith' | 'hand' | 'daes';
const LINES: VoiceLine[] = ['turn', 'radh', 'salam', 'hurry', 'okhith', 'hand', 'daes'];

/** رقم العبارة الجاهزة (`QUICK_PHRASES`) ← صوتها */
export const PHRASE_VOICE: Record<number, VoiceLine> = { 0: 'salam', 3: 'hand', 12: 'hurry', 13: 'okhith' };

const buffers = new Map<VoiceLine, Promise<AudioBuffer | null>>();

function load(c: AudioContext, k: VoiceLine) {
  let p = buffers.get(k);
  if (!p) {
    p = fetch(`/hand/voice/${k}.m4a`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('voice'))))
      .then((b) => c.decodeAudioData(b))
      .catch(() => {
        buffers.delete(k);
        return null;
      });
    buffers.set(k, p);
  }
  return p;
}

/** تحميل بهدوء لما تنفتح الطاولة، عشان أول صوت ما يتأخر */
export function preloadVoices() {
  const c = ac();
  if (c) LINES.forEach((k) => void load(c, k));
}

let playing: AudioBufferSourceNode | null = null;

/** يشغّل الصوت (واللي قبله ينقطع عشان ما يتداخلون) */
export function playVoice(k: VoiceLine, delay = 0) {
  const c = ac();
  if (!c) return;
  void load(c, k).then((buf) => {
    if (!buf || !ac()) return;
    try {
      playing?.stop();
    } catch {
      /* already */
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const g = c.createGain();
    g.gain.value = 0.95 * gameSoundDuck();
    src.connect(g).connect(c.destination);
    src.start(c.currentTime + delay);
    playing = src;
    src.onended = () => {
      if (playing === src) playing = null;
    };
  });
}
