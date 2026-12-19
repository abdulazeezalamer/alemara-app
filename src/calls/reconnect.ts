import { hubCheck, hubSend, hubStatus } from '../realtime/hub';

/**
 * A call that lost its path (weak signal, WiFi ↔ 4G) finds a new one by itself: an ICE restart on the
 * same connection, so the mic, camera, filters and the call's clock all carry on.
 *
 * Only the caller makes offers (so the two phones never offer at once); the callee asks for one.
 *   call:rneed   callee → caller   "I lost you, send a new offer"
 *   call:roffer  caller → callee   new offer, numbered
 *   call:ranswer callee → caller   its answer, same number
 * An older copy of the app ignores these, and the call ends after GIVE_UP_MS.
 */
export const GIVE_UP_MS = 40_000;
const TICK_MS = 700;
/** No answer to an offer (or no offer after asking): try again. */
const RETRY_MS = 4_000;
/** Answered: the new path gets this long to come up before another try. */
const SETTLE_MS = 8_000;

interface Options {
  pc: RTCPeerConnection;
  role: 'caller' | 'callee';
  callId: string;
  peerUid: string;
  iceServers: () => Promise<RTCIceServer[]>;
  /** Waits until the phone's addresses are known (or the time passes). */
  gathered: (pc: RTCPeerConnection, ms: number) => Promise<void>;
  /** The addresses that came early can be used now. */
  flushCandidates: (pc: RTCPeerConnection) => void;
  onLost: (lost: boolean) => void;
  onGiveUp: () => void;
}

export class CallRecovery {
  /** When the sound was lost (0 = all well). */
  lostAt = 0;
  private timer = 0;
  private stopped = false;
  private busy = false;
  private n = 0;
  private answered = 0;
  private lastTry = 0;
  private lastAnswer = 0;
  private work: Promise<void> = Promise.resolve();
  private o: Options;

  constructor(o: Options) {
    this.o = o;
  }

  private get connected() {
    const s = this.o.pc.iceConnectionState;
    return s === 'connected' || s === 'completed';
  }

  /** The path is lost: keep trying until it's back. Safe to call again. */
  start() {
    if (this.stopped || this.lostAt) return;
    this.lostAt = Date.now();
    this.lastTry = 0;
    this.lastAnswer = 0;
    this.o.onLost(true);
    hubCheck();
    window.addEventListener('online', this.now);
    this.timer = window.setInterval(this.tick, TICK_MS);
    this.tick();
  }

  /** The path is back. */
  done() {
    if (!this.lostAt) return;
    this.lostAt = 0;
    this.clear();
    this.o.onLost(false);
  }

  stop() {
    this.stopped = true;
    this.clear();
  }

  private clear() {
    window.clearInterval(this.timer);
    window.removeEventListener('online', this.now);
  }

  /** The phone's network came back: don't wait for the next turn. */
  private now = () => {
    this.lastTry = 0;
    this.lastAnswer = 0;
    hubCheck();
    this.tick();
  };

  private tick = () => {
    if (this.stopped || !this.lostAt) return;
    const t = Date.now();
    // After a restart the state can stay "connected" without an event.
    if (this.connected && this.lastAnswer && t - this.lastAnswer > 1500) return this.done();
    if (t - this.lostAt > GIVE_UP_MS) {
      this.stop();
      this.o.onGiveUp();
      return;
    }
    if (this.busy) return;
    if (this.lastAnswer ? t - this.lastAnswer < SETTLE_MS : t - this.lastTry < RETRY_MS) return;
    if (hubStatus() !== 'open') {
      hubCheck();
      return;
    }
    this.lastTry = t;
    this.lastAnswer = 0;
    hubCheck();
    if (this.o.role === 'callee') hubSend({ t: 'call:rneed', to: this.o.peerUid, callId: this.o.callId });
    else void this.offer();
  };

  private async refreshServers() {
    // TURN passwords run out on long calls. With a dead network this must not hold things up.
    const servers = await Promise.race([
      this.o.iceServers().catch(() => null),
      new Promise<null>((r) => window.setTimeout(() => r(null), 2500)),
    ]);
    // Never swap working TURN servers for an answer that came without any.
    const hasTurn = servers?.some((s) => [s.urls].flat().some((u) => /^turns?:/.test(u)));
    if (!servers || !hasTurn) return;
    try {
      this.o.pc.setConfiguration({ iceServers: servers });
    } catch {
      // keep the ones it has
    }
  }

  private async addresses(ms: number) {
    // Gathering starts a moment after the description is set.
    await new Promise((r) => window.setTimeout(r, 60));
    await this.o.gathered(this.o.pc, ms);
  }

  private async offer() {
    const { pc } = this.o;
    if (pc.signalingState !== 'stable' && pc.signalingState !== 'have-local-offer') return;
    this.busy = true;
    try {
      await this.refreshServers();
      if (this.stopped || !this.lostAt) return;
      const n = ++this.n;
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      await this.addresses(1200);
      const d = pc.localDescription;
      if (this.stopped || !d) return;
      hubSend({ t: 'call:roffer', to: this.o.peerUid, callId: this.o.callId, n, offer: { type: d.type, sdp: d.sdp } });
      this.lastTry = Date.now();
    } catch (e) {
      console.warn('[calls] restart offer failed', e);
    } finally {
      this.busy = false;
    }
  }

  /** Caller: the other phone lost me (maybe before I noticed). */
  onNeed() {
    if (this.o.role !== 'caller') return;
    if (this.lostAt) return;
    this.start();
  }

  /** Callee: a new offer. One at a time, newest wins. */
  onOffer(n: number, offer: RTCSessionDescriptionInit) {
    if (this.o.role !== 'callee' || this.stopped || !(n > this.n)) return;
    this.n = n;
    this.start();
    this.lastAnswer = Date.now();
    this.work = this.work.then(async () => {
      const { pc } = this.o;
      if (this.stopped || n !== this.n) return;
      try {
        await this.refreshServers();
        await pc.setRemoteDescription(offer);
        this.o.flushCandidates(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        await this.addresses(1000);
        const d = pc.localDescription;
        if (this.stopped || !d || n !== this.n) return;
        hubSend({ t: 'call:ranswer', to: this.o.peerUid, callId: this.o.callId, n, answer: { type: d.type, sdp: d.sdp } });
        this.lastAnswer = Date.now();
      } catch (e) {
        console.warn('[calls] restart answer failed', e);
      }
    });
  }

  /** Caller: his answer to my latest offer. */
  async onAnswer(n: number, answer: RTCSessionDescriptionInit) {
    const { pc } = this.o;
    if (this.stopped || n !== this.n || n === this.answered || pc.signalingState !== 'have-local-offer') return;
    this.answered = n;
    this.lastAnswer = Date.now();
    try {
      await pc.setRemoteDescription(answer);
      this.o.flushCandidates(pc);
    } catch (e) {
      console.warn('[calls] restart answer not applied', e);
      this.lastAnswer = 0;
    }
  }
}
