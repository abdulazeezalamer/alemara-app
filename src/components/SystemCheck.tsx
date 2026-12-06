import React, { useState } from 'react';
import { Copy, Stethoscope } from '@phosphor-icons/react';
import { TURN_ENDPOINT, getIceServers, lastTurnResult } from '../utils/iceServers';
import {
  PUSH_ENDPOINT_VALUE,
  VAPID_KEY_PRESENT,
  debugFcmToken,
  isIOS,
  isStandalone,
  pushSupported,
  savedFcmToken,
  sendTestPushDebug,
} from '../utils/push';
import { IMAGE_FAIL_LABEL, imageFailureSummary } from '../utils/imageDiagnostics';

type Line = { ok: boolean | null; label: string; detail?: string };

/** Shows only the start of a value, never the whole thing. */
const mask = (v: string, keep = 14) => (v.length > keep ? `${v.slice(0, keep)}…` : v);

/** Masked host + the path, so a wrong path (/push vs /turn) shows. */
const maskUrl = (v: string) => {
  try {
    const u = new URL(v);
    return `${mask(u.origin, 18)} ${u.pathname}`;
  } catch {
    return mask(v);
  }
};

const mark = (ok: boolean | null) => (ok === null ? 'ℹ️' : ok ? '✅' : '❌');

/** 5 seconds of ICE gathering with the same servers calls use. */
async function gatherCandidates(iceServers: RTCIceServer[]) {
  const counts = { host: 0, srflx: 0, prflx: 0, relay: 0 };
  const errors: string[] = [];
  const pc = new RTCPeerConnection({ iceServers });
  try {
    pc.createDataChannel('probe');
    pc.onicecandidate = (e) => {
      const c = e.candidate?.candidate;
      if (!c) return;
      const typ = / typ (\w+)/.exec(c)?.[1] as keyof typeof counts | undefined;
      if (typ && typ in counts) counts[typ] += 1;
    };
    pc.onicecandidateerror = (e) => {
      const ev = e as RTCPeerConnectionIceErrorEvent;
      if (errors.length < 4) errors.push(`${ev.errorCode} ${ev.errorText || ''} (${ev.url || ''})`.trim());
    };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise<void>((resolve) => {
      const t = window.setTimeout(resolve, 5000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          window.clearTimeout(t);
          resolve();
        }
      };
    });
  } finally {
    pc.close();
  }
  return { counts, errors };
}

export const SystemCheck: React.FC<{ hasTokenOnAccount: boolean }> = ({ hasTokenOnAccount }) => {
  const [lines, setLines] = useState<Line[]>([]);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setRunning(true);
    setCopied(false);
    const out: Line[] = [];
    const push = (l: Line) => {
      out.push(l);
      setLines([...out]);
    };
    try {
      /* 1) Build env */
      push({ ok: Boolean(PUSH_ENDPOINT_VALUE), label: 'VITE_PUSH_ENDPOINT', detail: PUSH_ENDPOINT_VALUE ? maskUrl(PUSH_ENDPOINT_VALUE) : 'مو موجود بالنسخة' });
      push({ ok: Boolean(TURN_ENDPOINT), label: 'VITE_TURN_ENDPOINT', detail: TURN_ENDPOINT ? maskUrl(TURN_ENDPOINT) : 'مو موجود بالنسخة' });
      push({ ok: VAPID_KEY_PRESENT, label: 'VITE_FIREBASE_VAPID_KEY', detail: VAPID_KEY_PRESENT ? 'موجود' : 'مو موجود بالنسخة' });

      /* 1b) Chat images that failed to open this session */
      const imgs = imageFailureSummary();
      push({
        ok: imgs.count === 0,
        label: 'صور ما انفتحت بهالجلسة',
        detail:
          imgs.count === 0
            ? 'ولا صورة'
            : `${imgs.count} — ${[...imgs.byReason].map(([r, n]) => `${IMAGE_FAIL_LABEL[r]}: ${n}`).join('، ')}` +
              ` · آخرها: ${imgs.recent.map((id) => mask(id, 18)).join('، ')}`,
      });

      /* 2) TURN from the Worker */
      const servers = await getIceServers({ fresh: true });
      const tr = lastTurnResult;
      const turnUrls = servers.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls])).filter((u) => /^turns?:/.test(u));
      push({
        ok: Boolean(tr?.ok),
        label: 'طلب TURN من الـ Worker',
        detail: tr
          ? `HTTP ${tr.status <= 0 ? (tr.status === 0 ? 'ما وصل' : 'ما انطلب') : tr.status} · iceServers: ${tr.servers.length} · روابط TURN: ${turnUrls.length}${
              tr.error ? ` · الخطأ: ${tr.error}` : ''
            }${tr.status === 401 ? ' (التوكن مرفوض)' : tr.status === 403 ? ' (مو عضو معتمد أو الـ Origin مو مسموح)' : tr.status >= 500 ? ' (خطأ بالـ Worker)' : ''}`
          : 'ما فيه نتيجة',
      });

      /* 3) ICE gathering */
      if (typeof RTCPeerConnection === 'undefined') {
        push({ ok: false, label: 'فحص ICE', detail: 'المتصفح ما يدعم WebRTC' });
      } else {
        push({ ok: null, label: 'فحص ICE', detail: 'نجمع candidates لمدة ٥ ثواني…' });
        const { counts, errors } = await gatherCandidates(servers);
        out.pop();
        push({
          ok: counts.relay > 0,
          label: 'فحص ICE',
          detail: `host: ${counts.host} · srflx: ${counts.srflx} · relay: ${counts.relay}${
            counts.relay === 0 ? ' ← TURN ما يشتغل' : ''
          }${errors.length ? ` · أخطاء: ${errors.join(' | ')}` : ''}`,
        });
      }

      /* 4) Notifications */
      const perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      push({
        ok: perm === 'granted',
        label: 'إذن الإشعارات',
        detail: `${perm}${isIOS() ? ` · iPhone${isStandalone() ? ' (من الشاشة الرئيسية)' : ' (من المتصفح — لازم من الشاشة الرئيسية)'}` : ''}`,
      });
      let swOk = false;
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        swOk = Boolean(reg?.active);
        let sub = 'ما فيه';
        try {
          sub = (await reg?.pushManager?.getSubscription()) ? 'فيه' : 'ما فيه';
        } catch {
          sub = 'ما قدرنا نقرأه';
        }
        push({
          ok: swOk,
          label: 'Service worker',
          detail: reg ? `${reg.active ? 'مسجّل وشغّال' : 'مسجّل بس مو شغّال'} · push subscription: ${sub}` : 'مو مسجّل',
        });
      } else {
        push({ ok: false, label: 'Service worker', detail: 'المتصفح ما يدعمه' });
      }
      const saved = savedFcmToken();
      push({
        ok: Boolean(saved) && hasTokenOnAccount,
        label: 'FCM token',
        detail: `بالجهاز: ${saved ? `فيه (…${saved.slice(-6)})` : 'ما فيه'} · بحسابك: ${hasTokenOnAccount ? 'محفوظ' : 'مو محفوظ'}`,
      });
      if (pushSupported() && perm === 'granted') {
        const fresh = await debugFcmToken();
        push({
          ok: Boolean(fresh.token),
          label: 'getToken الحين',
          detail: fresh.token
            ? `زبط (…${fresh.token.slice(-6)})${saved && fresh.token !== saved ? ' — يختلف عن المحفوظ، اضغط فعّل الإشعارات' : ''}`
            : fresh.error || 'فشل',
        });
      }
      const test = await sendTestPushDebug();
      push({
        ok: test.status >= 200 && test.status < 300 && !/"ok":false/.test(test.body) && !/"tokens":0/.test(test.body),
        label: 'إشعار تجربة من الـ Worker',
        detail: `HTTP ${test.status <= 0 ? (test.status === 0 ? 'ما وصل' : 'ما انطلب') : test.status} · ${test.body}`,
      });
    } catch (err) {
      push({ ok: false, label: 'الفحص وقف', detail: String((err as Error)?.message || err) });
    } finally {
      setRunning(false);
    }
  };

  const text = () =>
    [
      `فحص النظام — ${new Date().toLocaleString('en-GB')}`,
      `UA: ${navigator.userAgent}`,
      ...lines.map((l) => `${mark(l.ok)} ${l.label}${l.detail ? `: ${l.detail}` : ''}`),
    ].join('\n');

  const copy = async () => {
    const t = text();
    try {
      await navigator.clipboard.writeText(t);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = t;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-2 rounded-xl border border-white/10 p-3">
      <p className="flex items-center gap-2 text-[12.5px] font-extrabold text-[#F3D98B]">
        <Stethoscope weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
        فحص النظام
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={running}
          onClick={run}
          className="flex min-h-[40px] flex-1 items-center justify-center rounded-xl border border-[#D4AF37]/35 text-[13px] font-bold text-[#F3D98B] disabled:opacity-60"
        >
          {running ? 'نفحص…' : 'افحص'}
        </button>
        {lines.length > 0 && !running && (
          <button
            type="button"
            onClick={copy}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 text-[13px] font-bold text-[#E8DAC6]"
          >
            <Copy weight="duotone" className="h-4 w-4" />
            {copied ? 'انسخت ✅' : 'انسخ النتائج'}
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <ul className="space-y-1.5">
          {lines.map((l, i) => (
            <li key={i} className="text-[12px] leading-relaxed text-[#E8DAC6]">
              <span className="font-bold">
                {mark(l.ok)} {l.label}
              </span>
              {l.detail && (
                <span dir="auto" className="block break-all text-[11px] text-[#B9A590]">
                  {l.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
