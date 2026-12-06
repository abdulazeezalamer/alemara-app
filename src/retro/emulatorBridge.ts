/**
 * The app's side of public/play.html: one EmulatorJS game in an iframe, driven by
 * postMessage (same origin only). See play.html for the message list.
 */

export interface BootOptions {
  ejsCore: string;
  core: string;
  fileName: string;
  gameName: string;
  rom: ArrayBuffer;
  /** A save state to start from («كمّل من حيث وقفت»). */
  state?: ArrayBuffer | null;
  /** Battery save (SRAM) to put back before the game runs. */
  sram?: ArrayBuffer | null;
  volume: number;
  muted: boolean;
}

export interface SavedState {
  state: ArrayBuffer;
  shot: ArrayBuffer | null;
  sram: ArrayBuffer | null;
}

type Msg =
  | { t: 'ready' }
  | { t: 'progress'; text: string }
  | { t: 'started' }
  | { t: 'error'; msg: string }
  | { t: 'audio'; locked: boolean }
  | { t: 'saved'; req: number; state?: ArrayBuffer; shot?: ArrayBuffer | null; sram?: ArrayBuffer | null; error?: string }
  | { t: 'loaded'; req: number; error?: string };

export interface BridgeEvents {
  onProgress?: (text: string) => void;
  onStarted?: () => void;
  onError?: (msg: string) => void;
  onAudioLocked?: (locked: boolean) => void;
}

export class EmulatorBridge {
  private frame: HTMLIFrameElement;
  private ready = false;
  private queue: Array<{ msg: unknown; transfer: Transferable[] }> = [];
  private seq = 0;
  private pending = new Map<number, (m: Msg) => void>();
  private events: BridgeEvents;
  private onMessage = (e: MessageEvent) => {
    if (e.origin !== window.location.origin || e.source !== this.frame.contentWindow) return;
    const m = e.data as Msg;
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'ready':
        this.ready = true;
        this.queue.splice(0).forEach((q) => this.post(q.msg, q.transfer));
        break;
      case 'progress':
        this.events.onProgress?.(m.text);
        break;
      case 'started':
        this.started = true;
        this.events.onStarted?.();
        break;
      case 'error':
        this.events.onError?.(m.msg);
        break;
      case 'audio':
        this.events.onAudioLocked?.(m.locked);
        break;
      case 'saved':
      case 'loaded': {
        const cb = this.pending.get(m.req);
        if (cb) {
          this.pending.delete(m.req);
          cb(m);
        }
        break;
      }
    }
  };
  started = false;

  constructor(frame: HTMLIFrameElement, events: BridgeEvents) {
    this.frame = frame;
    this.events = events;
    window.addEventListener('message', this.onMessage);
  }

  dispose() {
    window.removeEventListener('message', this.onMessage);
    this.pending.forEach((cb, req) => cb({ t: 'saved', req, error: 'closed' }));
    this.pending.clear();
  }

  private post(msg: unknown, transfer: Transferable[] = []) {
    const w = this.frame.contentWindow;
    if (!w) return;
    if (!this.ready) {
      this.queue.push({ msg, transfer });
      return;
    }
    w.postMessage(msg, window.location.origin, transfer);
  }

  boot(o: BootOptions) {
    const transfer: Transferable[] = [o.rom];
    if (o.state) transfer.push(o.state);
    if (o.sram) transfer.push(o.sram);
    this.post({ t: 'boot', ...o }, transfer);
  }

  input(index: number, pressed: boolean) {
    if (this.started) this.post({ t: 'input', i: index, v: pressed ? 1 : 0 });
  }

  pause() {
    this.post({ t: 'pause' });
  }

  resume() {
    this.post({ t: 'resume' });
  }

  fastForward(on: boolean) {
    this.post({ t: 'ff', on });
  }

  reset() {
    this.post({ t: 'reset' });
  }

  volume(v: number, muted: boolean) {
    this.post({ t: 'volume', v, muted });
  }

  /**
   * iPhone: sound may only start inside a tap. Called straight from the app's own
   * pointer handler (same-origin frame), so the tap counts for the game's AudioContext.
   */
  unlockAudio() {
    try {
      (this.frame.contentWindow as (Window & { alemaraUnlockAudio?: () => void }) | null)?.alemaraUnlockAudio?.();
    } catch {
      /* not ready */
    }
  }

  save(timeoutMs = 6000): Promise<SavedState | null> {
    if (!this.started) return Promise.resolve(null);
    const req = ++this.seq;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(req);
        resolve(null);
      }, timeoutMs);
      this.pending.set(req, (m) => {
        window.clearTimeout(timer);
        if (m.t === 'saved' && m.state && !m.error) resolve({ state: m.state, shot: m.shot ?? null, sram: m.sram ?? null });
        else resolve(null);
      });
      this.post({ t: 'save', req });
    });
  }

  load(state: ArrayBuffer): Promise<boolean> {
    if (!this.started) return Promise.resolve(false);
    const req = ++this.seq;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(req);
        resolve(false);
      }, 5000);
      this.pending.set(req, (m) => {
        window.clearTimeout(timer);
        resolve(m.t === 'loaded' && !m.error);
      });
      this.post({ t: 'load', req, state }, [state]);
    });
  }
}
