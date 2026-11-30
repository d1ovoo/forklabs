/**
 * LLM client for the nightly pipeline only (CLAUDE.md: never on a user request).
 * Groq free tier, Qwen by default: the model is picked from what the key can use unless LLM_MODEL
 * is set. Daily tokens are the real limit (~200K), so calls stop at a budget and the rest waits for
 * tomorrow. Tokens per minute are paced from the usage each response reports.
 */
import { config } from "./config";
import { log, sleep } from "./util";

const BASE = "https://api.groq.com/openai/v1";

export class LlmBudgetExhausted extends Error {}

type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };

export type Llm = {
  model: string;
  json<T>(system: string, user: string): Promise<T | null>;
  usage(): { tokens: number; calls: number; failures: number };
};

function key(): string | null {
  return process.env.GROQ_API_KEY || null;
}

async function pickModel(apiKey: string): Promise<string> {
  if (process.env.LLM_MODEL) return process.env.LLM_MODEL;
  const res = await fetch(`${BASE}/models`, { headers: { authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`Groq models ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const { data } = (await res.json()) as { data: { id: string; active?: boolean }[] };
  const ids = data.filter((m) => m.active !== false).map((m) => m.id);
  const qwen = ids.filter((id) => /qwen/i.test(id) && !/guard|vision|tts|whisper/i.test(id)).sort().reverse();
  if (!qwen.length) throw new Error(`No Qwen model available on this key. Set LLM_MODEL. Available: ${ids.join(", ")}`);
  return qwen[0]!;
}

/** Pull the first JSON object out of a reply, ignoring <think> blocks and code fences. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in reply");
  return JSON.parse(cleaned.slice(start, end + 1));
}

export async function createLlm(): Promise<Llm | null> {
  const apiKey = key();
  if (!apiKey) {
    log("llm", "GROQ_API_KEY not set; skipping LLM stages");
    return null;
  }
  const model = await pickModel(apiKey);
  log("llm", `using ${model}`);

  let tokens = 0;
  let calls = 0;
  let failures = 0;
  const minute: { at: number; tokens: number }[] = [];
  let jsonMode = true;

  const pace = async (estimate: number) => {
    for (;;) {
      const now = Date.now();
      while (minute.length && now - minute[0]!.at > 60_000) minute.shift();
      const used = minute.reduce((s, m) => s + m.tokens, 0);
      if (used + estimate <= config.llm.tokensPerMinute || minute.length === 0) return;
      await sleep(60_000 - (now - minute[0]!.at) + 250);
    }
  };

  async function chat(system: string, user: string): Promise<string> {
    const estimate = Math.ceil((system.length + user.length) / 3.5) + config.llm.maxOutputTokens;
    if (tokens + estimate > config.llm.dailyTokenBudget) throw new LlmBudgetExhausted("daily token budget reached");
    for (let attempt = 1; ; attempt++) {
      await pace(estimate);
      const body: Record<string, unknown> = {
        model,
        temperature: 0,
        max_tokens: config.llm.maxOutputTokens,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      };
      if (jsonMode) body.response_format = { type: "json_object" };
      const res = await fetch(`${BASE}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 429 && attempt < 4) {
        const wait = Number(res.headers.get("retry-after") ?? "20") * 1000;
        // A daily cap (very long wait) means stop for tonight rather than sit in the job.
        if (wait > 10 * 60_000) throw new LlmBudgetExhausted("Groq daily limit reached");
        await sleep(wait + 500);
        continue;
      }
      if (res.status === 400 && jsonMode && attempt < 2) {
        jsonMode = false; // some models reject JSON mode; the prompt still asks for JSON
        continue;
      }
      if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = (await res.json()) as { choices: { message: { content: string | null } }[]; usage?: Usage };
      const used = data.usage?.total_tokens ?? estimate;
      tokens += used;
      calls++;
      minute.push({ at: Date.now(), tokens: used });
      return data.choices[0]?.message.content ?? "";
    }
  }

  return {
    model,
    async json<T>(system: string, user: string): Promise<T | null> {
      // Validate the JSON, retry once, skip on failure (SPEC §6.4).
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          return extractJson(await chat(system, user)) as T;
        } catch (err) {
          if (err instanceof LlmBudgetExhausted) throw err;
          if (attempt === 2) {
            failures++;
            log("llm", "giving up on a batch", { error: String(err).slice(0, 200) });
          }
        }
      }
      return null;
    },
    usage: () => ({ tokens, calls, failures }),
  };
}
