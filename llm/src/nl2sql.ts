// 질문 → SQL 만들기 → 검사 → 실행. 검사나 실행에 실패하면 오류를 알려 주고 한 번 더 고치게 한다.

import type { Pool } from 'mysql2/promise';
import type { SqlGenerator, Turn } from './llm-client.ts';
import { buildSystemPrompt, repairMessage } from './prompt.ts';
import type { PromptVariant } from './prompt.ts';
import { validateSql } from './validate.ts';
import { runNl2Sql, SqlExecError } from './run.ts';

export interface AskOptions {
  question: string;
  uid: number;
  country: string;
  pool: Pool;               // nl2sql 계정 풀
  generator: SqlGenerator;
  variant?: PromptVariant;  // 기본 'full'
  tagNames?: string[];
  maxRepairs?: number;      // 기본 1
  maxRows?: number;         // 기본 100
  timeoutMs?: number;       // 기본 3000
}

export interface Attempt {
  sql: string | null;
  stage: 'generate' | 'validate' | 'execute' | 'ok';
  error?: string;
  llmMs: number;
}

export type Status = 'ok' | 'unanswerable' | 'failed';

export interface AskResult {
  question: string;
  status: Status;
  /** 사용자에게 보여 줄 한 줄 (SQL 설명 또는 답할 수 없는 이유 또는 오류) */
  message: string;
  /** 실제로 실행한 SQL (LIMIT 붙인 뒤) */
  sql: string | null;
  columns: string[];
  rows: Record<string, unknown>[];
  attempts: Attempt[];
  llmMs: number;
  dbMs: number;
}

export async function askQuestion(o: AskOptions): Promise<AskResult> {
  const question = o.question.trim();
  const base = { question, sql: null, columns: [] as string[], rows: [] as Record<string, unknown>[], llmMs: 0, dbMs: 0 };
  if (!question) return { ...base, status: 'failed', message: '질문이 비어 있습니다', attempts: [] };
  if (question.length > 300) return { ...base, status: 'failed', message: '질문은 300자까지입니다', attempts: [] };
  if (!Number.isInteger(o.uid) || o.uid <= 0) return { ...base, status: 'failed', message: '사용자 번호가 올바르지 않습니다', attempts: [] };

  const system = buildSystemPrompt(o.variant ?? 'full', { country: o.country, tagNames: o.tagNames });
  const turns: Turn[] = [{ role: 'user', text: question }];
  const attempts: Attempt[] = [];
  let llmMs = 0;
  const maxRepairs = o.maxRepairs ?? 1;

  for (let i = 0; i <= maxRepairs; i++) {
    let gen;
    try {
      gen = await o.generator.generate(system, turns);
    } catch (e) {
      attempts.push({ sql: null, stage: 'generate', error: (e as Error).message, llmMs: 0 });
      return { ...base, status: 'failed', message: `LLM 호출 실패: ${(e as Error).message}`, attempts, llmMs };
    }
    llmMs += gen.ms;

    if (!gen.answerable || !gen.sql) {
      attempts.push({ sql: null, stage: 'ok', llmMs: gen.ms });
      return { ...base, status: 'unanswerable', message: gen.reason || '이 질문은 DB로 답할 수 없습니다', attempts, llmMs };
    }

    const v = validateSql(gen.sql, { maxRows: o.maxRows ?? 100 });
    if (!v.ok) {
      const err = v.errors.join(' / ');
      attempts.push({ sql: gen.sql, stage: 'validate', error: err, llmMs: gen.ms });
      turns.push({ role: 'assistant', text: gen.raw }, { role: 'user', text: repairMessage('validate', err) });
      continue;
    }

    try {
      const r = await runNl2Sql(o.pool, o.uid, v.sql, o.timeoutMs ?? 3000);
      attempts.push({ sql: v.sql, stage: 'ok', llmMs: gen.ms });
      return { question, status: 'ok', message: gen.reason, sql: v.sql, columns: r.columns, rows: r.rows, attempts, llmMs, dbMs: r.ms };
    } catch (e) {
      if (!(e instanceof SqlExecError)) throw e; // DB 연결 문제 등은 그대로 올림
      attempts.push({ sql: v.sql, stage: 'execute', error: e.message, llmMs: gen.ms });
      turns.push({ role: 'assistant', text: gen.raw }, { role: 'user', text: repairMessage('execute', e.message) });
    }
  }

  const last = attempts[attempts.length - 1];
  return { ...base, status: 'failed', message: `SQL을 만들지 못했습니다: ${last?.error ?? ''}`, sql: last?.sql ?? null, attempts, llmMs };
}
