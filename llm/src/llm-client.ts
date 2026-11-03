// LLM 호출. 공급자(Gemini · Claude · OpenAI)는 .env 의 LLM_PROVIDER, LLM_MODEL 로 고른다.
// SDK 없이 fetch 로 부르므로 Node 18 이상이면 추가 설치가 필요 없다.
// 모든 공급자에게 같은 JSON 형식 { answerable, sql, reason } 으로 답하게 한다.

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

export interface GenOutput {
  /** 이 DB로 답할 수 있는 질문인가 */
  answerable: boolean;
  sql: string | null;
  /** answerable=false 이면 이유, true 이면 SQL을 어떻게 짰는지 한 줄 */
  reason: string;
  /** LLM이 돌려준 원문 (다시 고치게 할 때 대화에 넣음) */
  raw: string;
  ms: number;
}

export interface SqlGenerator {
  readonly name: string; // 예: gemini/gemini-flash-latest (결과 표에 씀)
  generate(system: string, turns: Turn[]): Promise<GenOutput>;
}

export class LlmError extends Error {}

export type Provider = 'gemini' | 'anthropic' | 'openai';

export interface LlmConfig {
  provider: Provider;
  model: string;
  apiKey: string;
  timeoutMs?: number;
}

export const DEFAULT_MODELS: Record<Provider, string> = {
  gemini: 'gemini-flash-latest', // 최신 Flash 를 가리키는 별칭. 고정하려면 예: gemini-2.5-flash
  anthropic: 'claude-haiku-4-5',
  openai: 'gpt-4.1-mini',
};

/** process.env 에서 설정을 읽는다: LLM_PROVIDER, LLM_MODEL, LLM_API_KEY */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const provider = (env.LLM_PROVIDER ?? 'gemini').toLowerCase() as Provider;
  if (!(provider in DEFAULT_MODELS)) {
    throw new LlmError(`LLM_PROVIDER 는 gemini | anthropic | openai 중 하나여야 합니다 (지금: ${env.LLM_PROVIDER})`);
  }
  const apiKey = env.LLM_API_KEY ?? '';
  if (!apiKey) throw new LlmError('LLM_API_KEY 가 비어 있습니다. llm/.env 를 채워 주세요');
  return { provider, model: env.LLM_MODEL || DEFAULT_MODELS[provider], apiKey, timeoutMs: Number(env.LLM_TIMEOUT_MS) || 30000 };
}

export function createGenerator(cfg: LlmConfig): SqlGenerator {
  switch (cfg.provider) {
    case 'gemini': return geminiGenerator(cfg);
    case 'anthropic': return anthropicGenerator(cfg);
    case 'openai': return openaiGenerator(cfg);
  }
}

// ---- 응답 형식 ---------------------------------------------------------------

const JSON_INSTRUCTION =
  '반드시 JSON 객체 하나로만 답한다: {"answerable": true|false, "sql": "SELECT …" 또는 null, "reason": "한 줄 설명"}';

function parseOutput(raw: string, ms: number): GenOutput {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new LlmError(`LLM 응답이 JSON 이 아닙니다: ${raw.slice(0, 200)}`);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new LlmError(`LLM 응답 JSON 을 읽지 못했습니다: ${raw.slice(0, 200)}`);
  }
  const sql = typeof obj.sql === 'string' && obj.sql.trim() ? obj.sql.trim() : null;
  const answerable = obj.answerable === false ? false : sql !== null;
  return { answerable, sql: answerable ? sql : null, reason: String(obj.reason ?? ''), raw, ms };
}

/** 429(호출 한도)·503(과부하)이면 잠시 기다렸다가 최대 3번 다시 부른다 */
async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await postOnce(url, headers, body, timeoutMs);
    } catch (e) {
      const status = (e as LlmError & { status?: number }).status;
      if (attempt >= 3 || (status !== 429 && status !== 503)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt + Math.random() * 500));
    }
  }
}

async function postOnce(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new LlmError(`LLM API 오류 ${res.status}: ${text.slice(0, 300)}`) as LlmError & { status?: number };
      err.status = res.status;
      throw err;
    }
    return JSON.parse(text);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new LlmError(`LLM 응답이 ${timeoutMs}ms 안에 오지 않았습니다`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---- Gemini (Google AI Studio) ----------------------------------------------
// https://ai.google.dev/api/generate-content

function geminiGenerator(cfg: LlmConfig): SqlGenerator {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
  return {
    name: `gemini/${cfg.model}`,
    async generate(system, turns) {
      const t0 = Date.now();
      const data = await postJson(url, { 'x-goog-api-key': cfg.apiKey }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              answerable: { type: 'BOOLEAN' },
              sql: { type: 'STRING', nullable: true },
              reason: { type: 'STRING' },
            },
            required: ['answerable', 'sql', 'reason'],
            propertyOrdering: ['answerable', 'sql', 'reason'],
          },
        },
      }, cfg.timeoutMs ?? 30000);
      const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
      const raw = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
      if (!raw) {
        throw new LlmError(`Gemini 빈 응답 (finishReason=${data?.candidates?.[0]?.finishReason}, ${JSON.stringify(data?.promptFeedback ?? {})})`);
      }
      return parseOutput(raw, Date.now() - t0);
    },
  };
}

// ---- Claude (Anthropic) -----------------------------------------------------
// https://docs.anthropic.com/en/api/messages

function anthropicGenerator(cfg: LlmConfig): SqlGenerator {
  return {
    name: `anthropic/${cfg.model}`,
    async generate(system, turns) {
      const t0 = Date.now();
      const data = await postJson('https://api.anthropic.com/v1/messages', {
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      }, {
        model: cfg.model,
        max_tokens: 2000,
        temperature: 0,
        system: `${system}\n\n${JSON_INSTRUCTION}`,
        messages: turns.map((t) => ({ role: t.role, content: t.text })),
      }, cfg.timeoutMs ?? 30000);
      const raw = (data?.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      return parseOutput(raw, Date.now() - t0);
    },
  };
}

// ---- OpenAI -----------------------------------------------------------------
// https://platform.openai.com/docs/api-reference/chat

function openaiGenerator(cfg: LlmConfig): SqlGenerator {
  return {
    name: `openai/${cfg.model}`,
    async generate(system, turns) {
      const t0 = Date.now();
      const data = await postJson('https://api.openai.com/v1/chat/completions', {
        authorization: `Bearer ${cfg.apiKey}`,
      }, {
        model: cfg.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${system}\n\n${JSON_INSTRUCTION}` },
          ...turns.map((t) => ({ role: t.role, content: t.text })),
        ],
      }, cfg.timeoutMs ?? 30000);
      const raw = data?.choices?.[0]?.message?.content ?? '';
      return parseOutput(raw, Date.now() - t0);
    },
  };
}
