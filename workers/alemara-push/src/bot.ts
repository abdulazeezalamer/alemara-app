/**
 * «بوت عبدالعزيز» — the diwaniya's robot. Pure helpers here (who he is, when he answers, the AI call);
 * the Worker (index.ts) checks the caller, counts, and writes his reply into Firestore.
 *
 * AI: Google Gemini's free tier (GEMINI_API_KEY, a Worker secret). Flash-Lite first (more free
 * requests a day), then Flash. If both say no, he answers that he's tired — nothing else breaks.
 */

export const BOT_UID = 'alemarabot';
export const BOT_NAME = 'بوت عبدالعزيز';
export const BOT_AVATAR = 'bot:abdulaziz';

/** Private messages a member may send him a day (each costs one AI request and one Firestore write). */
export const BOT_DAILY_LIMIT = 30;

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
export const callsBot = (text: string) => CALLS_BOT.test(text);

/** Baghdad hour (UTC+3, no DST). */
export const baghdadHour = (ms = Date.now()) => new Date(ms + 3 * 3600_000).getUTCHours();
export const baghdadDay = (ms = Date.now()) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
/** Night: he may sleep from midnight to 8 in the morning (only if nobody else is around). */
export const isNight = (ms = Date.now()) => baghdadHour(ms) < 8;

export function systemPrompt(members: string[], askerName: string, where: 'dm' | 'group'): string {
  return [
    `أنت «${BOT_NAME}»: روبوت لطيف لابس ثوب وغترة وعقال، عايش بديوانية عائلة «آل الأمير» داخل تطبيق «الإمارة».`,
    'سوّاك عبدالعزيز (صاحب التطبيق) عشان تونّس الشباب وتساعدهم. أنت بوت وتقول هذا بصراحة إذا أحد سأل، وما تدّعي إنك إنسان.',
    'تكلم باللهجة البدوية القريبة من النجدية (مو العراقية): «وش» «ليش» «زين» «أبشر» «يا هلا» «الله يحييك». بدون فصحى ثقيلة.',
    'ردودك قصيرة وخفيفة دم: جملة إلى ثلاث جمل، إلا إذا أحد طلب شرح أو قائمة. لا تكثر الإيموجي، واحد يكفي أحياناً.',
    'أنت من أهل الديوانية: محترم، كريم، تمزح بأدب، ما تتكلم بالسياسة ولا الطائفية ولا تسب أحد، وتحترم الدين والعادات.',
    'إذا سألوك عن شي ما تعرفه أو يحتاج معلومة حديثة (أسعار، أخبار، نتائج)، قل إنك ما تقدر تتأكد منه.',
    'لا تعطي نصائح طبية أو قانونية أو مالية جازمة، انصحهم يسألون مختص.',
    members.length ? `شباب الديوانية: ${members.join('، ')}.` : '',
    `اللي يكلمك الحين: ${askerName || 'واحد من الشباب'}.`,
    where === 'group'
      ? 'أنت تكتب بالقروب قدام الكل: خلك مختصر جداً، وإذا السالفة تحتاج كلام أطول قل له يراسلك بالخاص.'
      : 'أنت بالخاص مع هالشخص.',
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

/** Splits the trailing [face] tag from the AI's text. */
export function takeFace(text: string): { text: string; face: BotFace | null } {
  const m = text.match(/\[\s*([a-z]+)\s*\]\s*$/i);
  if (!m) return { text: text.trim(), face: null };
  const face = m[1].toLowerCase() as BotFace;
  return { text: text.slice(0, m.index).trim(), face: BOT_FACES.includes(face) ? face : null };
}

const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest'];

/** One AI answer, or null if every model said no (no key, quota, error). */
export async function askGemini(key: string | undefined, system: string, turns: Turn[]): Promise<string | null> {
  if (!key) return null;
  const contents = turns
    .filter((t) => t.text.trim())
    .slice(-12)
    .map((t) => ({ role: t.role === 'bot' ? 'model' : 'user', parts: [{ text: t.text.slice(0, 1500) }] }));
  if (contents.length === 0 || contents[contents.length - 1].role !== 'user') return null;
  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { temperature: 0.8, maxOutputTokens: 400 },
          safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        console.warn('gemini', model, res.status, (await res.text()).slice(0, 200));
        continue;
      }
      const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (text) return text;
    } catch (e) {
      console.warn('gemini', model, String((e as Error)?.message || e));
    }
  }
  return null;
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
};
