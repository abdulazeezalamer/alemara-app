/**
 * Getting a clip ready for the radio on the phone itself (nothing paid, no server):
 * read its length, and if it is over 10 MB re-encode it to ~96 kbps — AAC (an .aac
 * stream, plays everywhere) when the phone can, Opus in a small WebM otherwise.
 */

export const RADIO_AUDIO_EXT = /\.(mp3|m4a|aac|wav|mp4|ogg|opus|webm|caf|3gp|amr)$/i;

/** A usable MIME type for a picked file (Android often leaves file.type empty). */
export function radioMimeOf(file: File | Blob & { name?: string }): string {
  if (file.type) return file.type;
  const name = (file as File).name?.toLowerCase() || '';
  if (name.endsWith('.mp3')) return 'audio/mpeg';
  if (name.endsWith('.m4a') || name.endsWith('.mp4')) return 'audio/mp4';
  if (name.endsWith('.aac')) return 'audio/aac';
  if (name.endsWith('.wav')) return 'audio/wav';
  if (name.endsWith('.ogg') || name.endsWith('.opus')) return 'audio/ogg';
  if (name.endsWith('.webm')) return 'audio/webm';
  return 'audio/mpeg';
}

export const isRadioAudioFile = (file: File) => file.type.startsWith('audio/') || RADIO_AUDIO_EXT.test(file.name);

/** The clip's length in seconds (0 when the phone can't read it). */
export function probeAudioDuration(blob: Blob, timeoutMs = 12000): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('audio');
    a.preload = 'metadata';
    let done = false;
    const finish = (d: number) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      a.removeAttribute('src');
      a.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) && d > 0 ? d : 0);
    };
    const timer = window.setTimeout(() => finish(0), timeoutMs);
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) return finish(a.duration);
      // WebM from MediaRecorder has no length written: seek far to make it known.
      a.ondurationchange = () => Number.isFinite(a.duration) && a.duration > 0 && finish(a.duration);
      try {
        a.currentTime = 1e7;
      } catch {
        finish(0);
      }
    };
    a.onerror = () => finish(0);
    a.src = url;
  });
}

/* ---------------- Re-encoding (WebCodecs) ---------------- */

const BITRATE = 96_000;

type EncoderChoice = { kind: 'aac' | 'opus'; config: AudioEncoderConfig };

async function pickEncoder(sampleRate: number, channels: number): Promise<EncoderChoice | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const tries: EncoderChoice[] = [
    {
      kind: 'aac',
      config: {
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: channels,
        bitrate: BITRATE,
        aac: { format: 'adts' },
      } as AudioEncoderConfig,
    },
    { kind: 'opus', config: { codec: 'opus', sampleRate: 48000, numberOfChannels: channels, bitrate: BITRATE } },
  ];
  for (const c of tries) {
    try {
      const r = await AudioEncoder.isConfigSupported(c.config);
      if (r.supported) return c;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Re-encodes a clip to ~96 kbps. Throws a message for the member when it can't. */
export async function compressForRadio(
  blob: Blob,
  opts: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}
): Promise<{ blob: Blob; mimeType: string }> {
  const cantMsg = 'المقطع أكبر من ١٠ ميغا وجوالك ما يقدر يضغطه، اختر مقطع أصغر أو أقصر';
  const aborted = () => {
    if (opts.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
  };
  if (typeof AudioEncoder === 'undefined' || typeof OfflineAudioContext === 'undefined') throw new Error(cantMsg);

  // Decode (the phone's own decoder), resampled to 48 kHz.
  let decoded: AudioBuffer;
  try {
    const buf = await blob.arrayBuffer();
    aborted();
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    decoded = await ctx.decodeAudioData(buf);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new Error('جوالك ما قدر يقرأ هالمقطع عشان يضغطه، جرّب مقطع ثاني');
  }
  aborted();
  const channels = Math.min(2, decoded.numberOfChannels);
  const sampleRate = decoded.sampleRate;
  const choice = await pickEncoder(sampleRate, channels);
  if (!choice || (choice.kind === 'opus' && sampleRate !== 48000)) throw new Error(cantMsg);

  const parts: Uint8Array[] = [];
  const frames: Array<{ data: Uint8Array; timestampUs: number }> = [];
  let description: Uint8Array | null = null;
  let encodeError: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (choice.kind === 'aac') parts.push(data);
      else frames.push({ data, timestampUs: chunk.timestamp });
      const d = meta?.decoderConfig?.description;
      if (d && !description) {
        description = d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array((d as ArrayBufferView).buffer.slice(0));
      }
    },
    error: (e) => {
      encodeError = e;
    },
  });
  encoder.configure(choice.config);

  const total = decoded.length;
  const step = Math.round(sampleRate / 2); // half a second per AudioData
  const planes = Array.from({ length: channels }, (_, c) => decoded.getChannelData(c));
  try {
    for (let off = 0; off < total; off += step) {
      aborted();
      if (encodeError) throw encodeError;
      const n = Math.min(step, total - off);
      const data = new Float32Array(n * channels);
      for (let c = 0; c < channels; c += 1) data.set(planes[c].subarray(off, off + n), c * n);
      const ad = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: channels,
        timestamp: Math.round((off / sampleRate) * 1e6),
        data,
      });
      encoder.encode(ad);
      ad.close();
      while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 4));
      opts.onProgress?.(Math.min(0.99, off / total));
    }
    await encoder.flush();
  } catch (e) {
    try {
      encoder.close();
    } catch {
      /* already closed */
    }
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new Error(cantMsg);
  }
  encoder.close();
  if (encodeError) throw new Error(cantMsg);
  opts.onProgress?.(1);

  if (choice.kind === 'aac') {
    const out = new Blob(parts as BlobPart[], { type: 'audio/aac' });
    if (out.size < 500) throw new Error(cantMsg);
    return { blob: out, mimeType: 'audio/aac' };
  }
  const out = muxOpusWebm(frames, channels, (total / sampleRate) * 1000, description);
  return { blob: out, mimeType: 'audio/webm' };
}

/* ---------------- A minimal WebM (Matroska) writer for one Opus track ---------------- */

const te = new TextEncoder();

function cat(list: Uint8Array[]): Uint8Array {
  const len = list.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of list) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}
/** Element size as an 8-byte EBML vint. */
function size8(n: number): Uint8Array {
  const out = new Uint8Array(8);
  out[0] = 0x01;
  let v = n;
  for (let i = 7; i >= 1; i -= 1) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  return out;
}
const el = (id: number[], ...body: Uint8Array[]) => {
  const data = cat(body);
  return cat([new Uint8Array(id), size8(data.length), data]);
};
function uint(n: number): Uint8Array {
  const bytes: number[] = [];
  let v = Math.max(0, Math.floor(n));
  do {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  } while (v > 0);
  return new Uint8Array(bytes);
}
function f64(n: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n);
  return b;
}

function opusHead(channels: number, preSkip: number): Uint8Array {
  const b = new Uint8Array(19);
  b.set(te.encode('OpusHead'), 0);
  const dv = new DataView(b.buffer);
  b[8] = 1;
  b[9] = channels;
  dv.setUint16(10, preSkip, true);
  dv.setUint32(12, 48000, true);
  dv.setInt16(16, 0, true);
  b[18] = 0;
  return b;
}

function muxOpusWebm(
  frames: Array<{ data: Uint8Array; timestampUs: number }>,
  channels: number,
  durationMs: number,
  description: Uint8Array | null
): Blob {
  const head =
    description && description.length >= 19 && te.encode('OpusHead').every((c, i) => description[i] === c)
      ? description
      : opusHead(channels, 312);
  const preSkip = new DataView(head.buffer, head.byteOffset).getUint16(10, true);
  const ebml = el(
    [0x1a, 0x45, 0xdf, 0xa3],
    el([0x42, 0x86], uint(1)),
    el([0x42, 0xf7], uint(1)),
    el([0x42, 0xf2], uint(4)),
    el([0x42, 0xf3], uint(8)),
    el([0x42, 0x82], te.encode('webm')),
    el([0x42, 0x87], uint(4)),
    el([0x42, 0x85], uint(2))
  );
  const info = el(
    [0x15, 0x49, 0xa9, 0x66],
    el([0x2a, 0xd7, 0xb1], uint(1_000_000)),
    el([0x4d, 0x80], te.encode('alemara')),
    el([0x57, 0x41], te.encode('alemara')),
    el([0x44, 0x89], f64(durationMs))
  );
  const tracks = el(
    [0x16, 0x54, 0xae, 0x6b],
    el(
      [0xae],
      el([0xd7], uint(1)),
      el([0x73, 0xc5], uint(1)),
      el([0x83], uint(2)),
      el([0x86], te.encode('A_OPUS')),
      el([0x63, 0xa2], head),
      el([0x56, 0xaa], uint(Math.round((preSkip / 48000) * 1e9))),
      el([0x56, 0xbb], uint(80_000_000)),
      el([0xe1], el([0xb5], f64(48000)), el([0x9f], uint(channels)))
    )
  );
  const clusters: Uint8Array[] = [];
  let i = 0;
  while (i < frames.length) {
    const startMs = Math.round(frames[i].timestampUs / 1000);
    const blocks: Uint8Array[] = [el([0xe7], uint(startMs))];
    while (i < frames.length) {
      const rel = Math.round(frames[i].timestampUs / 1000) - startMs;
      if (rel > 10_000) break;
      const hdr = new Uint8Array(4);
      hdr[0] = 0x81;
      new DataView(hdr.buffer).setInt16(1, rel);
      hdr[3] = 0x80;
      blocks.push(el([0xa3], hdr, frames[i].data));
      i += 1;
    }
    clusters.push(el([0x1f, 0x43, 0xb6, 0x75], ...blocks));
  }
  const segment = el([0x18, 0x53, 0x80, 0x67], info, tracks, ...clusters);
  return new Blob([ebml, segment] as BlobPart[], { type: 'audio/webm' });
}
