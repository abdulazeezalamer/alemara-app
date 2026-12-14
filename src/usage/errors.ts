/**
 * «مراقبة الأخطاء» — any error on a member's phone goes to the Hub quietly (src/usage/report.ts),
 * once per kind of error per opening of the app; the bot then tells the admin (the Worker's cron).
 * Kept in localStorage until the Hub says it got it, so an error before the line is up isn't lost.
 * No imports on purpose (the error boundaries use this, and it must never pull Firebase in).
 */

declare const __APP_BUILD__: string;

export interface ErrItem {
  /** kind: the same message + place = the same error */
  s: string;
  /** message */
  m: string;
  /** where (top of the stack) */
  w: string;
  /** page / screen */
  p: string;
  /** app build */
  v: string;
  /** phone */
  ua: string;
  /** times on this phone since the last send */
  n: number;
  /** last time (ms) */
  at: number;
}

const KEY = 'alemara.errors.v1';
const MAX_QUEUE = 25;
const sentThisOpening = new Set<string>();

/** Nothing to do about these, and they'd fill the bot's message. */
const NOISE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /AbortError|The operation was aborted|signal is aborted/i,
  /NotAllowedError: play\(\) failed|The play\(\) request was interrupted|play\(\) can only be initiated/i,
  /Load failed$|Failed to fetch$|NetworkError when attempting/i,
  /The user aborted a request/i,
];

function read(): ErrItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as ErrItem[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(list: ErrItem[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_QUEUE)));
  } catch {
    // full / private mode
  }
}

function phone(): string {
  const ua = navigator.userAgent || '';
  const ios = /iPhone OS (\d+)[_.](\d+)/.exec(ua);
  if (ios) return `آيفون iOS ${ios[1]}.${ios[2]}`;
  const and = /Android (\d+(?:\.\d+)?)/.exec(ua);
  if (and) return `أندرويد ${and[1]}`;
  if (/iPad|Macintosh/.test(ua) && 'ontouchend' in document) return 'آيباد';
  return ua.slice(0, 40);
}

/** The first line of the stack that's ours (file:line, without the build hash). */
function where(stack: string): string {
  const lines = stack.split('\n').map((l) => l.trim()).filter(Boolean);
  const pick = lines.find((l) => /\/assets\/|\/src\//.test(l)) || lines[1] || lines[0] || '';
  return pick
    .replace(/^at\s+/, '')
    .replace(/https?:\/\/[^/]+/g, '')
    .replace(/-[A-Za-z0-9_]{8}\.js/g, '.js')
    .slice(0, 160);
}

/** Note an error (safe to call from anywhere; never throws). */
export function reportError(err: unknown, page = '') {
  try {
    const e = err as { message?: unknown; stack?: unknown; name?: unknown } | null;
    let m = typeof err === 'string' ? err : String(e?.message ?? err ?? '');
    if (e?.name && typeof e.name === 'string' && e.name !== 'Error' && !m.startsWith(e.name)) m = `${e.name}: ${m}`;
    m = m.replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!m || NOISE.some((r) => r.test(m))) return;
    const w = typeof e?.stack === 'string' ? where(e.stack) : '';
    const s = `${m.replace(/\d+/g, '#').slice(0, 120)}|${w.replace(/:\d+(:\d+)?\)?$/, '')}`.slice(0, 200);
    const p = (page || `${location.pathname}${location.hash}`).slice(0, 80);
    const list = read();
    const same = list.find((x) => x.s === s);
    if (same) {
      same.n += 1;
      same.at = Date.now();
    } else {
      if (sentThisOpening.has(s)) return; // already told the Hub this time
      list.push({ s, m, w, p, v: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : '', ua: phone(), n: 1, at: Date.now() });
    }
    write(list);
  } catch {
    // never let the reporter break anything
  }
}

export const pendingErrors = (): ErrItem[] => read();

/** The Hub kept these: drop them (by kind), and don't send the same kind again until the app reopens. */
export function settleErrors(sent: ErrItem[]) {
  const kinds = new Set(sent.map((x) => x.s));
  kinds.forEach((k) => sentThisOpening.add(k));
  write(read().filter((x) => !kinds.has(x.s)));
}

let installed = false;
/** window.onerror and unhandled promise rejections. */
export function installErrorCatcher() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (ev) => {
    // A broken <img>/<script> fires here too, without an error object: those aren't code errors.
    if (!(ev as ErrorEvent).error && !(ev as ErrorEvent).message) return;
    reportError((ev as ErrorEvent).error || (ev as ErrorEvent).message);
  });
  window.addEventListener('unhandledrejection', (ev) => reportError((ev as PromiseRejectionEvent).reason));
}
