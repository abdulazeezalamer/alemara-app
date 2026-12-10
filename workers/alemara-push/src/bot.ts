/**
 * «بوت عبدالعزيز» — the diwaniya's robot. Pure helpers here (who he is, when he answers, the AI call);
 * the Worker (index.ts) checks the caller, counts, and writes his reply into Firestore.
 *
 * AI: Google Gemini's free tier (GEMINI_API_KEY, a Worker secret). Flash-Lite first (more free
 * requests a day), then Flash. If Gemini says no, ai.ts tries the free fallbacks (Groq, Mistral,
 * OpenRouter, Workers AI); only if all say no he answers that he's tired — nothing else breaks.
 */

export const BOT_UID = 'alemarabot';
export const BOT_NAME = 'بوت عبدالعزيز';
export const BOT_AVATAR = 'bot:abdulaziz';

/** Private messages a member may send him a day (each costs one AI request and one Firestore write). */
export const BOT_DAILY_LIMIT = 50;

export type BotFace =
  | 'wave' | 'salam' | 'think' | 'laugh' | 'coffee' | 'sleep' | 'tired' | 'confused'
  | 'thumbs' | 'love' | 'wow' | 'annoyed' | 'bye' | 'typing' | 'party' | 'shrug';
export const BOT_FACES: BotFace[] = [
  'wave', 'salam', 'think', 'laugh', 'coffee', 'sleep', 'tired', 'confused',
  'thumbs', 'love', 'wow', 'annoyed', 'bye', 'typing', 'party', 'shrug',
];

const GREETING = /(^|\s)(السلام|سلام عليكم|السلام عليكم|مساء الخير|صباح الخير|مسا الخير|صباح النور|هلا والله|يا هلا|هلا بالربع)/;
const CALLS_BOT = /(بوت|البوت|@?بوت عبدالعزيز|يا روبوت|روبوت)/;

export const isGreeting = (text: string) => GREETING.test(text.trim());

/** «طفّ النور» / «ولّع النور»: done by the Worker itself (no AI), for everyone, through the hub. */
const NO_MARKS = /[\u064B-\u0652\u0640]/g;
const LIGHTS_OFF = /(طف|طفي|اطف|اطفي|سكر|سكري|بند|بندي)(ه|ها|و)?\s*(لنا\s*)?(ال)?(نور|انوار|أنوار|اضاءه|اضاءة|إضاءة|ليت|لايت|اللمبات|لمبات)/;
const LIGHTS_ON = /((ولع|شغل|افتح|رجع)(ه|ها|و)?\s*(لنا\s*)?(ال)?(نور|انوار|أنوار|اضاءه|اضاءة|إضاءة|ليت|لايت|اللمبات|لمبات))|(^|\s)ولع(ها|ه)?(\s|$|[!.؟?،])/;
export function lightsCommand(text: string): 'off' | 'on' | null {
  const t = ` ${text.replace(NO_MARKS, '')} `;
  if (/(^|\s)(لا|ما)\s+(ت|ن)?(طف|ولع|سكر)/.test(t)) return null; // «لا تطفي النور»
  if (LIGHTS_OFF.test(t)) return 'off';
  if (LIGHTS_ON.test(t)) return 'on';
  return null;
}
export const callsBot = (text: string) => CALLS_BOT.test(text);

/** Baghdad hour (UTC+3, no DST). */
export const baghdadHour = (ms = Date.now()) => new Date(ms + 3 * 3600_000).getUTCHours();
export const baghdadDay = (ms = Date.now()) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
/** Night: he may sleep from midnight to 8 in the morning (only if nobody else is around). */
export const isNight = (ms = Date.now()) => baghdadHour(ms) < 8;

export function systemPrompt(members: string[], askerName: string, where: 'dm' | 'group', canPostGroup = false): string {
  return [
    `أنت «${BOT_NAME}»: روبوت لطيف لابس ثوب وغترة وعقال، عايش بديوانية عائلة «آل الأمير» داخل تطبيق «الإمارة».`,
    'سوّاك عبدالعزيز (صاحب التطبيق) عشان تونّس الشباب وتساعدهم. أنت بوت وتقول هذا بصراحة إذا أحد سأل، وما تدّعي إنك إنسان.',
    'تكلم باللهجة البدوية القريبة من النجدية (مو العراقية): «وش» «ليش» «زين» «أبشر» «يا هلا» «الله يحييك». بدون فصحى ثقيلة.',
    'ردودك قصيرة وخفيفة دم: جملة إلى ثلاث جمل، إلا إذا أحد طلب شرح أو قائمة. لا تكثر الإيموجي، واحد يكفي أحياناً.',
    'أنت من أهل الديوانية: محترم، كريم، تمزح بأدب، ما تتكلم بالسياسة ولا الطائفية ولا تسب أحد، وتحترم الدين والعادات.',
    'إذا سألوك عن شي ما تعرفه أو يحتاج معلومة حديثة (أسعار، أخبار، نتائج)، قل إنك ما تقدر تتأكد منه.',
    'لا تعطي نصائح طبية أو قانونية أو مالية جازمة، انصحهم يسألون مختص.',
    'نور الديوانية يطفّونه بأمر «يا بوت طفّ النور» ويولّعونه بـ«يا بوت ولّع»، والنظام ينفذه لحاله. لا تقول إنك طفيت أو ولّعت شي بنفسك.',
    members.length ? `شباب الديوانية: ${members.join('، ')}.` : '',
    `اللي يكلمك الحين: ${askerName || 'واحد من الشباب'}.`,
    where === 'group'
      ? 'أنت تكتب بالقروب قدام الكل: خلك مختصر جداً، وإذا السالفة تحتاج كلام أطول قل له يراسلك بالخاص.'
      : 'أنت بالخاص مع هالشخص.',
    canPostGroup
      ? 'هذا عبدالعزيز صاحب التطبيق. إذا طلب منك تكتب أو تقول أو تسوي شي بالقروب (القروب، الديوانية، قل للشباب، بلّغهم…)، ' +
        'اكتب الرسالة اللي بتنزل بالقروب باسمك بين <group> و </group> (كاملة وجاهزة، بلهجتك، تخاطب فيها الشباب مباشرة)، ' +
        'وقبلها بالخاص قل له بجملة قصيرة إنك نزلتها. لا تستخدم <group> إلا إذا طلب منك صراحة شي للقروب.'
      : '',
    'في آخر ردك، على سطر لحاله، اكتب كلمة وحدة بين قوسين مربعين تختار فيها تعابير وجهك من هذي: ' +
      BOT_FACES.join('، ') +
      '. مثال: [laugh]. إذا ما يحتاج، اكتب [none].',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface Turn {
  role: 'user' | 'bot';
  text: string;
}

/** Pulls out the «<group>…</group>» part (the admin asked him to post in the group). */
export function takeGroup(text: string): { text: string; group: string } {
  const m = text.match(/<group>([\s\S]*?)<\/group>/i);
  if (!m) return { text, group: '' };
  return { text: (text.slice(0, m.index) + text.slice(m.index! + m[0].length)).trim(), group: m[1].trim() };
}

/** Splits the trailing [face] tag from the AI's text. */
export function takeFace(text: string): { text: string; face: BotFace | null } {
  const m = text.match(/\[\s*([a-z]+)\s*\]\s*$/i);
  if (!m) return { text: text.trim(), face: null };
  const face = m[1].toLowerCase() as BotFace;
  return { text: text.slice(0, m.index).trim(), face: BOT_FACES.includes(face) ? face : null };
}

// 2.5 is closed to new keys (Dec 2026); Gemini 3 takes thinkingLevel, not thinkingBudget.
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'];

const SAFETY = [
  // Only the clearly harmful is blocked: «ابو جراح» and the guys' banter tripped the medium setting.
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
];

export interface GeminiResult {
  text: string | null;
  /** The model that answered. */
  model?: string;
  /** Why it failed (short, for the admin only), e.g. "gemini-2.5-flash-lite 403: User location is not supported". */
  why: string;
}

/**
 * Asks Gemini (free tier). Thinking is off (it ate the whole token allowance and left an empty reply);
 * if a model refuses that setting it's asked again without it. Tries the next model on any failure.
 */
export async function askGemini(key: string | undefined, system: string, turns: Turn[]): Promise<GeminiResult> {
  if (!key) return { text: null, why: 'ما فيه مفتاح GEMINI_API_KEY' };
  const contents = turns
    .filter((t) => t.text.trim())
    .slice(-12)
    .map((t) => ({ role: t.role === 'bot' ? 'model' : 'user', parts: [{ text: t.text.slice(0, 1500) }] }));
  if (contents.length === 0 || contents[contents.length - 1].role !== 'user') return { text: null, why: 'ما فيه رسالة' };
  const whys: string[] = [];
  for (const model of GEMINI_MODELS) {
    for (const noThinking of [true, false]) {
      try {
        const generationConfig: Record<string, unknown> = { temperature: 0.8, maxOutputTokens: noThinking ? 1024 : 2048 };
        if (noThinking) generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.trim() },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig, safetySettings: SAFETY }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          const body = (await res.text()).replace(/\s+/g, ' ');
          const msg = body.match(/"message":\s*"([^"]{0,140})/)?.[1] || body.slice(0, 140);
          console.warn('gemini', model, res.status, msg);
          // A 400 may be the thinking setting: same model again without it.
          if (noThinking && res.status === 400) continue;
          whys.push(`${model} ${res.status}: ${msg}`);
          break;
        }
        const j = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
          promptFeedback?: { blockReason?: string };
        };
        const c = j.candidates?.[0];
        const text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
        if (text) return { text, model, why: '' };
        whys.push(`${model}: رد فاضي (${c?.finishReason || j.promptFeedback?.blockReason || 'بدون سبب'})`);
        break;
      } catch (e) {
        whys.push(`${model}: ${String((e as Error)?.message || e).slice(0, 100)}`);
        break;
      }
    }
  }
  return { text: null, why: whys.slice(0, 2).join(' | ') };
}

/* ---- his fixed lines (no AI needed) ---- */
export const LINES = {
  intro:
    'السلام عليكم يا الربع 👋\nأنا «بوت عبدالعزيز» 🤖، روبوت الديوانية الجديد. أرد السلام، وأسولف، وأجاوب على أسئلتكم.\nاللي يبي شي يراسلني بالخاص، أو يناديني هنا «يا بوت». ',
  salam: (name: string, heard: string) =>
    /سلام/.test(heard)
      ? `وعليكم السلام ورحمة الله ${name ? `يا ${name} ` : ''}🤍 يا هلا ومرحبا`
      : /صباح/.test(heard)
        ? `صباح النور والسرور ${name ? `يا ${name} ` : ''}☀️`
        : /مسا/.test(heard)
          ? `مساء الورد ${name ? `يا ${name} ` : ''}🌙`
          : `هلا والله ${name ? `بـ${name} ` : ''}🤍 حيّاك`,
  tired: 'تعبت اليوم والله 😮‍💨 طاقتي خلصت، كلمني بعدين ونكمل.',
  limit: 'خلّصت رسايلك معي اليوم 😅 نكمل بكرة إن شاء الله.',
  wake: 'هاه؟ 😴 صحيتني… أبشر، ',
  lightsOff: (name: string) => `أبشر${name ? ` يا ${name}` : ''}، طفّيتها 🌑\nوإذا نسيتوها تولّع لحالها بعد نص ساعة.`,
  lightsOn: (name: string) => `ولّعناها 💡${name ? ` على هواك يا ${name}` : ''}`,
  lightsFail: 'حاولت أطفيها وما ضبطت معي 😅 جرّبوا بعد شوي.',
};

/* ---- Hijri (Umm al-Qura, shifted by the admin's offset in KV) ---- */
export function hijriToday(offsetDays: number, ms = Date.now()): { year: number; month: number; day: number } | null {
  try {
    const f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
      timeZone: 'Asia/Baghdad',
    });
    const parts = f.formatToParts(new Date(ms + offsetDays * 86_400_000));
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const r = { year: n('year'), month: n('month'), day: n('day') };
    return Number.isFinite(r.month) && Number.isFinite(r.day) ? r : null;
  } catch {
    return null;
  }
}

export const EID_LINES = {
  fitr: 'عيدكم مبارك يا الربع 🎉\nتقبّل الله منا ومنكم صالح الأعمال، وكل عام وأنتم بخير وعساكم من عوّاده 🤍',
  adha: 'عيدكم مبارك يا الربع 🐑🎉\nتقبّل الله منا ومنكم ومن الحجاج، وكل عام وأنتم بخير 🤍',
};
