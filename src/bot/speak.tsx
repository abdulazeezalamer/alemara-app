import React, { useEffect, useState } from 'react';
import { SpeakerHigh, Stop } from '@phosphor-icons/react';

/**
 * «اسمعها» under the bot's messages: the phone reads it aloud with its own voice (speechSynthesis).
 * Nothing leaves the phone: no network, no Gemini, no Firebase.
 */
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
let speakingId: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

function arabicVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('ar'));
  return voices.find((v) => /sa/i.test(v.lang)) || voices.find((v) => /ae|kw|qa|bh|om/i.test(v.lang)) || voices[0] || null;
}

// Emojis, the «(للمشرف: …)» note and links aren't read.
const clean = (text: string) =>
  text
    .replace(/\(للمشرف:[\s\S]*\)$/, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\p{Extended_Pictographic}‍️]/gu, '')
    .replace(/[«»]/g, '')
    .trim();

export function stopSpeaking() {
  if (!canSpeak) return;
  window.speechSynthesis.cancel();
  speakingId = null;
  notify();
}

function speak(id: string, text: string) {
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(clean(text));
  u.lang = 'ar-SA';
  const v = arabicVoice();
  if (v) u.voice = v;
  u.rate = 0.95;
  u.onend = u.onerror = () => {
    if (speakingId === id) {
      speakingId = null;
      notify();
    }
  };
  speakingId = id;
  notify();
  synth.speak(u);
}

export const BotSpeakButton: React.FC<{ id: string; text: string }> = ({ id, text }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    // Some phones load their voices late.
    if (canSpeak) window.speechSynthesis.getVoices();
    return () => {
      listeners.delete(f);
    };
  }, []);
  if (!canSpeak || !clean(text)) return null;
  const on = speakingId === id;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (on) stopSpeaking();
        else speak(id, text);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className={`mt-1.5 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-bold active:scale-95 ${
        on ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F3D98B]' : 'border-[#D4AF37]/35 text-[#D9C59A]'
      }`}
    >
      {on ? <Stop weight="fill" className="h-3.5 w-3.5" /> : <SpeakerHigh weight="duotone" className="h-3.5 w-3.5" />}
      <span>{on ? 'وقّف' : 'اسمعها'}</span>
    </button>
  );
};
