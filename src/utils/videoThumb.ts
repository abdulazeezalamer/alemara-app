/**
 * A clip's first frame as a small JPEG data URL (~10 KB). The sender makes it when sending, and it
 * travels inside the message, so nobody downloads a video just to see what's in it. For clips sent
 * before that, the frame is made once the video was opened here, and kept on this phone only.
 */
const MAX_LEN = 22000; // the rules allow up to 24000 characters

export function captureVideoFrame(source: Blob | string, maxW = 320): Promise<string | null> {
  return new Promise((resolve) => {
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    const video = document.createElement('video');
    let done = false;
    const finish = (out: string | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // ignore
      }
      if (typeof source !== 'string') URL.revokeObjectURL(url);
      resolve(out);
    };
    const timer = window.setTimeout(() => finish(null), 8000);
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.onerror = () => finish(null);
    video.onloadedmetadata = () => {
      const d = Number.isFinite(video.duration) ? video.duration : 0;
      // A moment in: the very first frame is often black.
      const at = d > 0 ? Math.min(1, d * 0.25) : 0;
      try {
        video.currentTime = at || 0.01;
      } catch {
        finish(null);
      }
    };
    video.onseeked = () => {
      try {
        const w0 = video.videoWidth;
        const h0 = video.videoHeight;
        if (!w0 || !h0) return finish(null);
        const scale = Math.min(1, maxW / Math.max(w0, h0));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w0 * scale));
        canvas.height = Math.max(1, Math.round(h0 * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        let q = 0.62;
        let out = canvas.toDataURL('image/jpeg', q);
        while (out.length > MAX_LEN && q > 0.25) {
          q -= 0.1;
          out = canvas.toDataURL('image/jpeg', q);
        }
        finish(out.startsWith('data:image/jpeg;base64,') && out.length <= MAX_LEN ? out : null);
      } catch {
        finish(null);
      }
    };
    video.src = url;
    try {
      video.load();
    } catch {
      // ignore
    }
  });
}

/* ---- frames of older clips, kept on this phone (localStorage, ~60 at most) ---- */
const KEY = 'alemara:vthumbs';

function readAll(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function localVideoThumb(mediaId: string): string | null {
  return mediaId ? readAll()[mediaId] || null : null;
}

export function keepLocalVideoThumb(mediaId: string, thumb: string) {
  if (!mediaId || !thumb) return;
  try {
    const all = readAll();
    all[mediaId] = thumb;
    const keys = Object.keys(all);
    while (keys.length > 60) delete all[keys.shift() as string];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // storage full or off: no frame, nothing breaks
  }
}
