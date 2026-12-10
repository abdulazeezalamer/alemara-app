/**
 * The bot's brains, in order: Gemini first; if it says no, Groq, then Mistral, then OpenRouter's free
 * router, then Cloudflare Workers AI. All free tiers; each key is a Worker secret (none in the code).
 * A missing key just skips that one. The member's daily count is the Worker's business, not this file's:
 * one message counts once whichever brain answered it.
 */
import { askGemini, type Turn } from './bot';

export interface AiKeys {
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  /** Workers AI binding (wrangler `[ai]`), added by the deploy Action when the token allows it. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
}

export interface AiResult {
  text: string | null;
  /** Who answered, short (shown to the admin under the reply in his private chat). */
  by: string;
  /** Why each one before it failed (admin only). */
  why: string;
}

type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

/** The admin's note lines from earlier replies must not go back to the model. */
export const stripAdminNote = (text: string) => text.replace(/\n\n(— |\(للمشرف:)[^\n]*$/u, '').trim();

function toChat(system: string, turns: Turn[]): ChatMsg[] | null {
  const msgs = turns
    .filter((t) => t.text.trim())
    .slice(-12)
    .map((t): ChatMsg => ({ role: t.role === 'bot' ? 'assistant' : 'user', content: t.text.slice(0, 1500) }));
  if (msgs.length === 0 || msgs[msgs.length - 1].role !== 'user') return null;
  return [{ role: 'system', content: system }, ...msgs];
}

/** Reasoning models may leave their thinking in the text. */
const clean = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

async function errMsg(res: Response) {
  const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ');
  return body.match(/"message":\s*"([^"]{0,120})/)?.[1] || body.slice(0, 120);
}

/** Any OpenAI-style chat endpoint (Groq, Mistral, OpenRouter). Tries the models in order. */
async function askOpenAiStyle(
  label: string,
  url: string,
  key: string | undefined,
  models: string[],
  messages: ChatMsg[],
  extra: (model: string) => Record<string, unknown> = () => ({}),
): Promise<{ text: string | null; by: string; why: string }> {
  if (!key) return { text: null, by: '', why: `${label}: ما فيه مفتاح` };
  const whys: string[] = [];
  for (const model of models) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key.trim()}`,
          'HTTP-Referer': 'https://alemara-app.vercel.app',
          'X-Title': 'alemara',
        },
        body: JSON.stringify({ model, messages, temperature: 0.8, max_tokens: 1024, ...extra(model) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const msg = await errMsg(res);
        console.warn(label, model, res.status, msg);
        whys.push(`${model} ${res.status}: ${msg}`);
        // A bad key: the other models on it won't do better. (A 429 is per model on Groq and Mistral.)
        if (res.status === 401 || res.status === 403) break;
        continue;
      }
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = clean(j.choices?.[0]?.message?.content || '');
      if (text) return { text, by: `${label} · ${model}`, why: '' };
      whys.push(`${model}: رد فاضي`);
    } catch (e) {
      whys.push(`${model}: ${String((e as Error)?.message || e).slice(0, 80)}`);
    }
  }
  return { text: null, by: '', why: `${label}: ${whys.slice(0, 2).join('، ')}` };
}

async function askWorkersAi(ai: AiKeys['AI'], messages: ChatMsg[]): Promise<{ text: string | null; by: string; why: string }> {
  if (!ai) return { text: null, by: '', why: 'Workers AI: مو مربوط' };
  const whys: string[] = [];
  for (const model of ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast']) {
    try {
      const out = (await ai.run(model, { messages, max_tokens: 1024, temperature: 0.8 })) as {
        response?: string;
        choices?: { message?: { content?: string } }[];
      };
      const text = clean(out?.response || out?.choices?.[0]?.message?.content || '');
      if (text) return { text, by: `Workers AI · ${model.split('/').pop()}`, why: '' };
      whys.push(`${model}: رد فاضي`);
    } catch (e) {
      whys.push(`${model.split('/').pop()}: ${String((e as Error)?.message || e).slice(0, 80)}`);
    }
  }
  return { text: null, by: '', why: `Workers AI: ${whys.slice(0, 2).join('، ')}` };
}

export async function askAi(keys: AiKeys, system: string, turns: Turn[]): Promise<AiResult> {
  const clearTurns = turns.map((t) => ({ ...t, text: t.role === 'bot' ? stripAdminNote(t.text) : t.text }));
  const whys: string[] = [];

  const g = await askGemini(keys.GEMINI_API_KEY, system, clearTurns);
  if (g.text) return { text: g.text, by: `Gemini · ${g.model}`, why: '' };
  if (g.why) whys.push(`Gemini: ${g.why}`);

  const messages = toChat(system, clearTurns);
  if (!messages) return { text: null, by: '', why: whys.join(' | ') || 'ما فيه رسالة' };

  const tries = [
    () =>
      askOpenAiStyle('Groq', 'https://api.groq.com/openai/v1/chat/completions', keys.GROQ_API_KEY,
        ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'], messages,
        (m) => (m.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {})),
    () =>
      askOpenAiStyle('Mistral', 'https://api.mistral.ai/v1/chat/completions', keys.MISTRAL_API_KEY,
        ['mistral-small-latest', 'mistral-medium-latest'], messages),
    // One try only: OpenRouter counts failed requests against the 50 a day.
    () =>
      askOpenAiStyle('OpenRouter', 'https://openrouter.ai/api/v1/chat/completions', keys.OPENROUTER_API_KEY,
        ['openrouter/free'], messages),
    () => askWorkersAi(keys.AI, messages),
  ];
  for (const t of tries) {
    const r = await t();
    if (r.text) return { text: r.text, by: r.by, why: whys.join(' | ') };
    whys.push(r.why);
  }
  return { text: null, by: '', why: whys.join(' | ') };
}
