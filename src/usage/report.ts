/**
 * Hands the phone's Firebase counts (meter.ts) and its errors (errors.ts) to the Hub, over the
 * WebSocket that's already open — no extra request and zero Firebase. Every 5 minutes, when the
 * line opens, and right when the app goes to the background (the line stays up 4 more seconds).
 * Nothing is dropped until the Hub says it got it (use:ok / err:ok).
 */
import { hubSend, hubStatus, onHub, onHubStatus } from '../realtime/hub';
import { type Buckets, hasPending, pending, settle } from './meter';
import { type ErrItem, installErrorCatcher, pendingErrors, settleErrors } from './errors';

const EVERY_MS = 5 * 60_000;
const MAX_BYTES = 40_000; // the Hub takes up to 64 KB a message
let started = false;
let seq = 0;
const waitingUse = new Map<string, Buckets>();
const waitingErr = new Map<string, ErrItem[]>();

/** The oldest hours that fit in one message. */
function slice(all: Buckets): Buckets {
  const out: Buckets = {};
  for (const h of Object.keys(all).sort()) {
    out[h] = all[h];
    if (JSON.stringify(out).length > MAX_BYTES) {
      delete out[h];
      break;
    }
  }
  return out;
}

function flush() {
  if (hubStatus() !== 'open') return;
  if (hasPending() && waitingUse.size === 0) {
    const d = slice(pending());
    if (Object.keys(d).length) {
      const id = `u${Date.now().toString(36)}${(seq++).toString(36)}`;
      if (hubSend({ t: 'use', id, d })) waitingUse.set(id, d);
    }
  }
  const errs = pendingErrors();
  if (errs.length && waitingErr.size === 0) {
    const id = `e${Date.now().toString(36)}${(seq++).toString(36)}`;
    if (hubSend({ t: 'err', id, list: errs })) waitingErr.set(id, errs);
  }
}

export function startUsageReports() {
  if (started || typeof window === 'undefined') return;
  started = true;
  installErrorCatcher();
  onHub('use:ok', (m) => {
    const id = String(m.id || '');
    const d = waitingUse.get(id);
    if (d) settle(d);
    waitingUse.delete(id);
  });
  onHub('err:ok', (m) => {
    const id = String(m.id || '');
    const list = waitingErr.get(id);
    if (list) settleErrors(list);
    waitingErr.delete(id);
  });
  onHubStatus((s) => {
    // A message that never got its answer goes again on the next line (nothing was taken off yet).
    if (s !== 'open') {
      waitingUse.clear();
      waitingErr.clear();
      return;
    }
    window.setTimeout(flush, 3000);
  });
  window.setInterval(flush, EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
