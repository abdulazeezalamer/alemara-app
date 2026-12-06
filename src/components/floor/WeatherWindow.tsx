import React, { useEffect, useState } from 'react';
import { FloorSheet } from './FloorSheet';
import { toArabicDigits } from '../../utils/memberLocations';

/**
 * طقس الموصل, shown at the mashrabiya window on the right wall of diwaniya_bg
 * (the window frame is ≈ x 84.3–95.4 %, y 21.4–35.9 % of the 1080×2341 picture).
 * Open-Meteo: free, no key. Cached 30 minutes; on any failure it just isn't shown.
 */
const MOSUL = { lat: 36.34, lng: 43.13 };
const CACHE_KEY = 'alemara.weather.mosul.v1';
const TTL_MS = 30 * 60 * 1000;
const URL =
  `https://api.open-meteo.com/v1/forecast?latitude=${MOSUL.lat}&longitude=${MOSUL.lng}` +
  '&current=temperature_2m,weather_code,is_day' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min' +
  '&timezone=Asia%2FBaghdad&forecast_days=2';

interface Weather {
  fetchedAt: number;
  temp: number;
  code: number;
  isDay: boolean;
  days: Array<{ code: number; max: number; min: number }>;
}

/** WMO weather code → Arabic word and an icon (day / night). */
export function describeWeather(code: number, isDay = true): { label: string; icon: string } {
  if (code === 0) return { label: 'صحو', icon: isDay ? '☀️' : '🌙' };
  if (code === 1 || code === 2) return { label: 'غيوم خفيفة', icon: isDay ? '🌤️' : '☁️' };
  if (code === 3) return { label: 'غايم', icon: '☁️' };
  if (code === 45 || code === 48) return { label: 'ضباب', icon: '🌫️' };
  if (code >= 51 && code <= 57) return { label: 'رذاذ', icon: '🌦️' };
  if (code >= 61 && code <= 67) return { label: 'مطر', icon: '🌧️' };
  if (code >= 71 && code <= 77) return { label: 'ثلج', icon: '🌨️' };
  if (code >= 80 && code <= 82) return { label: 'زخات مطر', icon: '🌦️' };
  if (code === 85 || code === 86) return { label: 'زخات ثلج', icon: '🌨️' };
  if (code >= 95) return { label: 'رعد وبرق', icon: '⛈️' };
  return { label: 'متقلب', icon: '🌥️' };
}

const readCache = (): Weather | null => {
  try {
    const w = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') as Weather | null;
    return w && typeof w.temp === 'number' ? w : null;
  } catch {
    return null;
  }
};

export function useMosulWeather(): Weather | null {
  const [weather, setWeather] = useState<Weather | null>(() => readCache());
  useEffect(() => {
    let dead = false;
    const load = async () => {
      const cached = readCache();
      if (cached && Date.now() - cached.fetchedAt < TTL_MS) {
        setWeather(cached);
        return;
      }
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(URL, { signal: ctrl.signal });
        window.clearTimeout(t);
        if (!res.ok) throw new Error(String(res.status));
        const j = await res.json();
        const d = j.daily || {};
        const w: Weather = {
          fetchedAt: Date.now(),
          temp: Number(j.current?.temperature_2m),
          code: Number(j.current?.weather_code),
          isDay: j.current?.is_day !== 0,
          days: (d.time || []).slice(0, 2).map((_: string, i: number) => ({
            code: Number(d.weather_code?.[i]),
            max: Number(d.temperature_2m_max?.[i]),
            min: Number(d.temperature_2m_min?.[i]),
          })),
        };
        if (!Number.isFinite(w.temp) || !Number.isFinite(w.code)) throw new Error('bad data');
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(w));
        } catch {
          /* ignore */
        }
        if (!dead) setWeather(w);
      } catch {
        // Quietly gone: an hour-old reading is still better than nothing, older is not.
        if (!dead) setWeather(cached && Date.now() - cached.fetchedAt < 2 * TTL_MS ? cached : null);
      }
    };
    load();
    const t = window.setInterval(load, TTL_MS);
    return () => {
      dead = true;
      window.clearInterval(t);
    };
  }, []);
  return weather;
}

const deg = (n: number) => `${toArabicDigits(Math.round(n))}°`;

/** The little reading over the window. `roomW` sizes it with the room. */
export const WeatherWindow: React.FC<{ roomW: number }> = ({ roomW }) => {
  const weather = useMosulWeather();
  const [open, setOpen] = useState(false);
  if (!weather) return null;
  const now = describeWeather(weather.code, weather.isDay);
  const fs = Math.max(9, roomW * 0.03);

  return (
    <>
      {/* On the window glass (lower half), as if read off the window; the top of the right
          wall is where the stories strip sits. */}
      <div
        className="pointer-events-none absolute"
        style={{ left: '89.85%', top: '31%', transform: 'translate(-50%, -50%)', fontSize: fs }}
      >
        <button
          type="button"
          aria-label={`طقس الموصل: ${deg(weather.temp)} ${now.label}`}
          onClick={() => setOpen(true)}
          className="chat-no-callout pointer-events-auto flex items-center justify-center gap-[0.25em] rounded-full transition-transform duration-150 active:scale-90 focus:outline-none"
          dir="rtl"
          style={{
            padding: '0.18em 0.55em',
            background: 'linear-gradient(180deg, rgba(48,27,10,0.88), rgba(30,16,6,0.9))',
            border: '1px solid rgba(212,175,55,0.5)',
            boxShadow: '0 2px 6px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,226,170,0.2)',
            whiteSpace: 'nowrap',
            fontFamily: "'Tajawal', 'Cairo', sans-serif",
          }}
        >
          <span aria-hidden style={{ fontSize: '1.05em', lineHeight: 1 }}>{now.icon}</span>
          <span className="font-extrabold tabular-nums text-[#F7EFE4]" style={{ lineHeight: 1.1 }}>
            {deg(weather.temp)}
          </span>
        </button>
      </div>

      {open && (
        <FloorSheet icon={now.icon} title="طقس الموصل" subtitle={`الحين ${now.label}`} onClose={() => setOpen(false)}>
          <div className="flex items-end justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] py-5">
            <span className="text-[48px] font-extrabold leading-none text-[#F7EFE4] tabular-nums">{deg(weather.temp)}</span>
            {weather.days[0] && (
              <span className="mb-1 text-[13px] font-bold text-[#B9A590]">
                العظمى {deg(weather.days[0].max)} · الصغرى {deg(weather.days[0].min)}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {weather.days.map((d, i) => {
              const w = describeWeather(d.code, true);
              return (
                <div key={i} className="rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] p-3 text-center">
                  <p className="text-[12.5px] font-bold text-[#D4AF37]">{i === 0 ? 'اليوم' : 'بكرة'}</p>
                  <p className="mt-1 text-[26px] leading-none">{w.icon}</p>
                  <p className="mt-1 text-[13.5px] font-bold text-[#F7EFE4]">{w.label}</p>
                  <p className="mt-0.5 text-[12px] tabular-nums text-[#B9A590]">
                    {deg(d.max)} / {deg(d.min)}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="text-center text-[11px] text-[#8E7963]">المصدر: Open-Meteo</p>
        </FloorSheet>
      )}
    </>
  );
};
