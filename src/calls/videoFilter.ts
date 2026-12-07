import { warpFrom, type Landmarker, type Warp } from './faceShape';
/**
 * Video-call filters: the camera goes through a small WebGL shader (smoothing + colour) on the
 * phone itself, and the filtered picture is what's sent — so the others see it too.
 * Costs nothing on Firebase. Falls back to the plain camera if the phone can't do it.
 */

export interface CallFilter {
  id: string;
  name: string;
  /** 0..1 skin smoothing. */
  beauty: number;
  /** Column-major 3×3 colour matrix and an offset. */
  m: number[];
  off: [number, number, number];
  contrast: number;
  vignette: number;
  /** A colour for the little round button. */
  swatch: string;
}

/* ---- small colour-matrix helpers (row-major while building) ---- */
type M = number[]; // 9, row-major
const I: M = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mul = (a: M, b: M): M => {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) for (let k = 0; k < 3; k += 1) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
};
const sat = (s: number): M => {
  const [lr, lg, lb] = [0.2126, 0.7152, 0.0722];
  return [lr * (1 - s) + s, lg * (1 - s), lb * (1 - s), lr * (1 - s), lg * (1 - s) + s, lb * (1 - s), lr * (1 - s), lg * (1 - s), lb * (1 - s) + s];
};
const gain = (r: number, g: number, b: number): M => [r, 0, 0, 0, g, 0, 0, 0, b];
const SEPIA: M = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
const colMajor = (m: M) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

const f = (id: string, name: string, swatch: string, o: Partial<{ beauty: number; m: M; off: [number, number, number]; contrast: number; vignette: number }>): CallFilter => ({
  id,
  name,
  swatch,
  beauty: o.beauty ?? 0,
  m: colMajor(o.m ?? I),
  off: o.off ?? [0, 0, 0],
  contrast: o.contrast ?? 1,
  vignette: o.vignette ?? 0,
});

export const CALL_FILTERS: CallFilter[] = [
  f('none', 'بدون', '#6B6B6B', {}),
  f('smooth', 'نعومة', '#F4C7B8', { beauty: 0.75, m: mul(gain(1.03, 1.0, 0.98), sat(1.03)), off: [0.025, 0.02, 0.02] }),
  f('glow', 'إشراقة', '#FFE7A8', { beauty: 0.5, m: sat(1.12), off: [0.05, 0.045, 0.04], contrast: 1.04 }),
  f('warm', 'دافي', '#F2A65A', { m: mul(gain(1.09, 1.0, 0.86), sat(1.06)), off: [0.015, 0.0, 0.0] }),
  f('cool', 'بارد', '#7FB7E8', { m: mul(gain(0.9, 1.0, 1.12), sat(1.02)), off: [0, 0.01, 0.02] }),
  f('bw', 'أبيض وأسود', '#BDBDBD', { m: sat(0), contrast: 1.15 }),
  f('vintage', 'قديم', '#B08A5B', { m: SEPIA, contrast: 0.95, off: [0.02, 0.01, 0.0], vignette: 0.55 }),
  f('cinema', 'سينما', '#2F8F9D', { m: mul(gain(1.06, 0.98, 1.05), sat(1.12)), contrast: 1.18, off: [-0.02, -0.01, 0.0], vignette: 0.4 }),
  f('pink', 'وردي', '#F49AC1', { beauty: 0.35, m: mul(gain(1.07, 0.95, 1.05), sat(1.0)), off: [0.035, 0.02, 0.035] }),
  f('vivid', 'زاهي', '#E5484D', { m: sat(1.5), contrast: 1.08 }),
  f('sunset', 'غروب', '#E8713C', { m: mul(gain(1.16, 1.0, 0.8), sat(1.1)), off: [0.03, 0.01, 0.0], vignette: 0.45 }),
];

const VS = `attribute vec2 p; varying vec2 uv; void main(){ uv = vec2((p.x+1.0)*0.5, 1.0-(p.y+1.0)*0.5); gl_Position = vec4(p,0.0,1.0); }`;
const FS = `precision mediump float;
uniform sampler2D t; uniform vec2 px; uniform float beauty; uniform mat3 m; uniform vec3 off; uniform float contrast; uniform float vig;
uniform float shape; uniform float aspect;
uniform vec2 noseC; uniform float noseR; uniform float noseS;
uniform vec2 eyeL; uniform vec2 eyeR; uniform float eyeRad; uniform float eyeS;
uniform vec2 jawL; uniform vec2 jawR; uniform float jawRad; uniform vec2 jawVL; uniform vec2 jawVR;
varying vec2 uv;
float fall(vec2 p, vec2 c, float r){ vec2 d = (p - c) * vec2(aspect, 1.0); float x = length(d) / r; return x < 1.0 ? 1.0 - x * x : 0.0; }
vec2 bend(vec2 p){
  if (shape <= 0.0) return p;
  vec2 q = p;
  float k = fall(p, noseC, noseR); q = noseC + (q - noseC) * (1.0 + noseS * k);
  k = fall(p, eyeL, eyeRad); q = eyeL + (q - eyeL) * (1.0 - eyeS * k);
  k = fall(p, eyeR, eyeRad); q = eyeR + (q - eyeR) * (1.0 - eyeS * k);
  k = fall(p, jawL, jawRad); q -= jawVL * k * shape;
  k = fall(p, jawR, jawRad); q -= jawVR * k * shape;
  return q;
}
void main(){
  vec2 st = bend(uv);
  vec3 c = texture2D(t, st).rgb;
  if (beauty > 0.0) {
    vec3 sum = c; float w = 1.0;
    for (int i = -2; i <= 2; i++) {
      for (int j = -2; j <= 2; j++) {
        vec3 s = texture2D(t, st + vec2(float(i), float(j)) * px * 2.0).rgb;
        float d = distance(s, c);
        float k = exp(-d * d * 45.0);
        sum += s * k; w += k;
      }
    }
    c = mix(c, sum / w, beauty);
  }
  c = m * c + off;
  c = (c - 0.5) * contrast + 0.5;
  float d = distance(uv, vec2(0.5));
  c *= 1.0 - vig * smoothstep(0.35, 0.85, d);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Takes a camera track and gives back a filtered one. */
export class FilterPipeline {
  readonly output: MediaStreamTrack;
  private video: HTMLVideoElement;
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private tex: WebGLTexture;
  private filter: CallFilter = CALL_FILTERS[0];
  private landmarker: Landmarker | null = null;
  private shapeStrength = 0;
  private warp: Warp | null = null;
  private frameNo = 0;
  private slowMs = 0;
  /** Called once if «تجميل» is too heavy for this phone (it switches itself off). */
  onTooSlow: (() => void) | null = null;
  private running = true;
  private raf = 0;
  private timer = 0;

  static supported(): boolean {
    try {
      const c = document.createElement('canvas');
      return Boolean(c.getContext('webgl') && 'captureStream' in c);
    } catch {
      return false;
    }
  }

  constructor(source: MediaStreamTrack) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    Object.assign(this.video.style, { position: 'fixed', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none', left: '0', top: '0' });
    document.body.appendChild(this.video);

    this.canvas = document.createElement('canvas');
    this.canvas.width = 640;
    this.canvas.height = 480;
    const gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: false, antialias: false });
    if (!gl) throw new Error('no webgl');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    this.prog = gl.createProgram()!;
    gl.attachShader(this.prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(this.prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(this.prog);
    if (!gl.getProgramParameter(this.prog, gl.LINK_STATUS)) throw new Error('shader');
    gl.useProgram(this.prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const stream = (this.canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(24);
    this.output = stream.getVideoTracks()[0];
    this.setSource(source);
    this.loop();
  }

  setSource(track: MediaStreamTrack) {
    this.video.srcObject = new MediaStream([track]);
    void this.video.play().catch(() => {});
  }

  setFilter(filter: CallFilter) {
    this.filter = filter;
  }

  /** «تجميل»: 0 = off, up to 1 = strongest. */
  setShape(landmarker: Landmarker | null, strength: number) {
    this.landmarker = landmarker;
    this.shapeStrength = landmarker ? strength : 0;
    if (!landmarker) this.warp = null;
    this.slowMs = 0;
  }

  setStrength(strength: number) {
    if (this.landmarker) this.shapeStrength = strength;
  }

  get active() {
    return this.filter.id !== 'none' || this.shapeStrength > 0;
  }

  private draw() {
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    const gl = this.gl;
    if (this.canvas.width !== v.videoWidth || this.canvas.height !== v.videoHeight) {
      this.canvas.width = v.videoWidth;
      this.canvas.height = v.videoHeight;
      gl.viewport(0, 0, v.videoWidth, v.videoHeight);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
    const u = (n: string) => gl.getUniformLocation(this.prog, n);
    const F = this.filter;
    const aspect = v.videoWidth / v.videoHeight;
    if (this.landmarker && this.shapeStrength > 0) {
      const t0 = performance.now();
      // Find the face every other frame; in between the last place is reused.
      if (this.frameNo++ % 2 === 0) {
        try {
          const r = this.landmarker.detectForVideo(v, t0);
          const pts = r.faceLandmarks?.[0];
          this.warp = pts ? warpFrom(pts, aspect, this.warp) : null;
        } catch {
          this.warp = null;
        }
      }
      const took = performance.now() - t0;
      this.slowMs = this.slowMs * 0.95 + took * 0.05;
      if (this.slowMs > 60 && this.onTooSlow) {
        const cb = this.onTooSlow;
        this.onTooSlow = null;
        this.setShape(null, 0);
        cb();
      }
    }
    const W = this.warp;
    const S = this.shapeStrength;
    gl.uniform1f(u('shape'), W && S > 0 ? S : 0);
    gl.uniform1f(u('aspect'), aspect);
    if (W && S > 0) {
      gl.uniform2f(u('noseC'), W.nose[0], W.nose[1]);
      gl.uniform1f(u('noseR'), W.noseR);
      gl.uniform1f(u('noseS'), 0.32 * S);
      gl.uniform2f(u('eyeL'), W.eyeL[0], W.eyeL[1]);
      gl.uniform2f(u('eyeR'), W.eyeR[0], W.eyeR[1]);
      gl.uniform1f(u('eyeRad'), W.eyeRad);
      gl.uniform1f(u('eyeS'), 0.22 * S);
      gl.uniform2f(u('jawL'), W.jawL[0], W.jawL[1]);
      gl.uniform2f(u('jawR'), W.jawR[0], W.jawR[1]);
      gl.uniform1f(u('jawRad'), W.jawRad);
      gl.uniform2f(u('jawVL'), W.jawVL[0] * 0.2, W.jawVL[1] * 0.2);
      gl.uniform2f(u('jawVR'), W.jawVR[0] * 0.2, W.jawVR[1] * 0.2);
    }
    gl.uniform2f(u('px'), 1 / v.videoWidth, 1 / v.videoHeight);
    gl.uniform1f(u('beauty'), F.beauty);
    gl.uniformMatrix3fv(u('m'), false, new Float32Array(F.m));
    gl.uniform3f(u('off'), F.off[0], F.off[1], F.off[2]);
    gl.uniform1f(u('contrast'), F.contrast);
    gl.uniform1f(u('vig'), F.vignette);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private loop() {
    // requestAnimationFrame stops when the screen is hidden; a timer keeps frames going then.
    const tick = () => {
      if (!this.running) return;
      this.draw();
      if (document.hidden) this.timer = window.setTimeout(tick, 1000 / 15);
      else this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.timer);
    this.output.stop();
    this.video.srcObject = null;
    this.video.remove();
  }
}

const KEY = 'alemara:callFilter';
export function savedFilterId(): string {
  try {
    return localStorage.getItem(KEY) || 'none';
  } catch {
    return 'none';
  }
}
export function saveFilterId(id: string) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
}
