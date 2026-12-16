import { ac, settings } from '../plot4/sfx';

/**
 * موسيقى الهاند بالخلفية: ملفات من عزيز (`public/hand/music`)، تشتغل لوب بدون فاصل (Web Audio).
 * الملف ينحمّل أول مرة تختاره بس (مو مع التطبيق)، وينحفظ بالذاكرة لين تسكّر.
 */

export const TRACKS = [
  { id: 'track1', name: 'جلسة الديوانية', src: '/hand/music/track1.m4a' },
  { id: 'track2', name: 'سمرة الليل', src: '/hand/music/track2.m4a' },
] as const;
export type TrackId = 'off' | (typeof TRACKS)[number]['id'];

const KEY = 'alemara:hand:music';
export const savedTrack = (): TrackId => {
  try {
    const v = localStorage.getItem(KEY);
    return v && TRACKS.some((t) => t.id === v) ? (v as TrackId) : 'off';
  } catch {
    return 'off';
  }
};

const BASE_VOL = 0.45;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
let master: GainNode | null = null;
let source: AudioBufferSourceNode | null = null;
let current: TrackId = 'off';
let duck = 1;
let token = 0;

function load(c: AudioContext, src: string) {
  let p = buffers.get(src);
  if (!p) {
    p = fetch(src)
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b))
      .catch(() => {
        buffers.delete(src);
        return null;
      });
    buffers.set(src, p);
  }
  return p;
}

function stopAll() {
  token += 1;
  const s = source;
  const m = master;
  source = null;
  master = null;
  if (m) {
    m.gain.setTargetAtTime(0.0001, m.context.currentTime, 0.35);
    window.setTimeout(() => {
      try {
        s?.stop();
      } catch {
        /* already */
      }
      m.disconnect();
    }, 1600);
  }
}

/** يشغّل مقطوعة (أو يطفي بـ'off'). ينحفظ الاختيار. */
export function playMusic(id: TrackId) {
  current = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
  stopAll();
  if (id === 'off' || !settings.sound) return;
  const c = ac();
  const t = TRACKS.find((x) => x.id === id);
  if (!c || !t) return;
  const my = token;
  void load(c, t.src).then((buf) => {
    if (!buf || my !== token || current !== id) return;
    master = c.createGain();
    master.gain.value = 0.0001;
    master.gain.setTargetAtTime(BASE_VOL * duck, c.currentTime, 0.8);
    master.connect(c.destination);
    source = c.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.connect(master);
    source.start();
  });
}

export const stopMusic = () => stopAll();

/** وقت الكلام بالمايك تخف الموسيقى */
export function setMusicDuck(v: number) {
  duck = v;
  if (master) master.gain.setTargetAtTime(BASE_VOL * duck, master.context.currentTime, 0.25);
}
