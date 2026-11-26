// NL2SQL 평가: 기준 SQL 11개(Level 1·2·3)와 LLM이 만든 SQL의 결과를 비교해 표로 남긴다.
//
//   npm run eval                       # .env 의 모델로, 프롬프트 basic · full 둘 다
//   npm run eval -- --variant full     # full 만
//   npm run eval -- --repeat 3         # 질문마다 3번 (LLM 결과가 흔들리는지)
//   LLM_PROVIDER=anthropic LLM_MODEL=claude-haiku-4-5 LLM_API_KEY=… npm run eval   # 다른 모델
//
// 더미 데이터(02_dummy_data.sql)와 04_nl2sql_setup.sql 을 넣은 DB에서 돌린다. nl2sql 계정만 쓴다.
// 결과: 화면 표 + eval/results/<시각>_<모델>.md (보고서에 붙일 표) + 같은 이름의 .json

import 'dotenv/config';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  askQuestion, configFromEnv, createGenerator, createNl2SqlPool, dbConfigFromEnv,
  loadTagNames, runNl2Sql, validateSql,
} from '../src/index.ts';
import type { AskResult, PromptVariant } from '../src/index.ts';
import { compareResults } from './compare.ts';
import type { Comparison } from './compare.ts';

interface Question {
  id: number;
  level: string;
  question: string;
  reference_sql: string;
  dummy_rows: number;
  dummy_answer: string;
}

interface Row {
  variant: PromptVariant;
  run: number;
  q: Question;
  res: AskResult;
  cmp: Comparison | null;
  firstTry: boolean;
}

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    variant: { type: 'string', default: 'both' },
    repeat: { type: 'string', default: '1' },
    only: { type: 'string' }, // 예: --only L3 또는 --only 7
  },
});

const data = JSON.parse(readFileSync(join(here, 'questions.json'), 'utf8')) as { uid: number; country: string; questions: Question[] };
const uid = Number(process.env.EVAL_UID ?? data.uid);
const country = process.env.EVAL_COUNTRY ?? data.country;
const variants: PromptVariant[] = args.variant === 'both' ? ['basic', 'full'] : [args.variant as PromptVariant];
const repeat = Math.max(1, Number(args.repeat));
const delayMs = Number(process.env.EVAL_DELAY_MS ?? 1000); // 무료 등급 호출 한도를 피하려고 질문 사이에 쉼
const questions = data.questions.filter((q) => !args.only || q.level === args.only || String(q.id) === args.only);

const generator = createGenerator(configFromEnv());
const pool = createNl2SqlPool(dbConfigFromEnv());

async function main(): Promise<void> {
  const tagNames = await loadTagNames(pool);

  // 기준 SQL 먼저 실행 (검사기도 통과해야 함)
  const refs = new Map<number, Awaited<ReturnType<typeof runNl2Sql>>>();
  let dummyOk = true;
  for (const q of questions) {
    const v = validateSql(q.reference_sql);
    if (!v.ok) throw new Error(`기준 SQL ${q.id}번이 검사기를 통과하지 못함: ${v.errors.join(', ')}`);
    const r = await runNl2Sql(pool, uid, v.sql);
    refs.set(q.id, r);
    if (r.rows.length !== q.dummy_rows) dummyOk = false;
  }
  if (!dummyOk) console.warn('⚠ 기준 SQL 행 수가 더미 데이터 값과 다릅니다. 더미가 아닌 DB이거나 05_tests.sql 이 바뀌었습니다. (비교는 그대로 진행)');

  console.log(`모델 ${generator.name} · 사용자 ${uid} · ${country} · 프롬프트 ${variants.join(', ')} · ${repeat}회\n`);
  const rows: Row[] = [];
  for (const variant of variants) {
    for (let run = 1; run <= repeat; run++) {
      for (const q of questions) {
        const res = await askQuestion({ question: q.question, uid, country, pool, generator, variant, tagNames });
        const cmp = res.status === 'ok' ? compareResults(refs.get(q.id)!, res) : null;
        const firstTry = res.status === 'ok' && res.attempts.length === 1;
        rows.push({ variant, run, q, res, cmp, firstTry });
        const mark = cmp?.pass ? 'PASS' : 'FAIL';
        const why = !cmp ? `${res.status}: ${res.message}` : cmp.pass ? '' : `행 ${cmp.genRows}/${cmp.refRows}${cmp.content ? '' : ' · 내용 다름'}`;
        console.log(`${mark} [${variant}] ${q.level} #${q.id} ${q.question}  ${why}  (시도 ${res.attempts.length}, ${res.llmMs}ms)`);
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  const md = report(rows, refs);
  console.log('\n' + md.split('\n## 질문별')[0]);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
  const outDir = join(here, 'results');
  mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${stamp}_${generator.name.replace(/[^\w.-]+/g, '_')}`);
  writeFileSync(`${base}.md`, md);
  writeFileSync(`${base}.json`, JSON.stringify(rows.map((r) => ({
    variant: r.variant, run: r.run, id: r.q.id, level: r.q.level, question: r.q.question,
    status: r.res.status, pass: r.cmp?.pass ?? false, firstTry: r.firstTry, cmp: r.cmp,
    sql: r.res.sql, message: r.res.message, attempts: r.res.attempts, llmMs: r.res.llmMs,
  })), null, 2));
  console.log(`\n저장: ${base}.md`);
}

function pct(a: number, b: number): string {
  return b ? `${a}/${b} (${Math.round((100 * a) / b)}%)` : '-';
}

// 과제 안내서의 이름으로 부른다: basic = Simple Prompting, full = Schema·업무 규칙 보강 Prompting
const VARIANT_NAME: Record<PromptVariant, string> = {
  basic: 'Simple (기본 Schema만)',
  full: '보강 (Schema·업무 규칙)',
};

/** 결과 앞부분을 마크다운 표로 (보고서용). 행이 많으면 앞 n줄만 보이고 전체 행 수를 적는다 */
function preview(columns: string[], rows: Record<string, unknown>[], n = 5): string[] {
  if (rows.length === 0) return ['(결과 0행)'];
  const cell = (v: unknown) => (v === null || v === undefined ? 'NULL' : String(v)).replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 40);
  const out = [`| ${columns.join(' | ')} |`, `|${columns.map(() => '---').join('|')}|`];
  for (const r of rows.slice(0, n)) out.push(`| ${columns.map((c) => cell(r[c])).join(' | ')} |`);
  out.push('', `전체 ${rows.length}행${rows.length > n ? ` (앞 ${n}행만 표시)` : ''}`);
  return out;
}

function verdict(r: Row): string {
  if (r.cmp?.pass) return `정답 (행 ${r.cmp.genRows}/${r.cmp.refRows}, 기준 첫 열 값 모두 포함)`;
  if (r.cmp) return `오답: 실행은 됐지만 결과가 다름 (행 ${r.cmp.genRows}/${r.cmp.refRows}${r.cmp.content ? '' : ', 기준 첫 열 값 빠짐'})`;
  if (r.res.status === 'unanswerable') return `오답: 답할 수 없는 질문이라고 함 (${r.res.message})`;
  return `오답: SQL을 만들거나 실행하지 못함 (${r.res.message})`;
}

function report(rows: Row[], refs: Map<number, { columns: string[]; rows: Record<string, unknown>[] }>): string {
  const levels = ['L1', 'L2', 'L3'];
  const lines: string[] = [];
  lines.push(`# NL2SQL 평가 결과`, '');
  lines.push(`- 모델: ${generator.name}`);
  lines.push(`- 일시: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}`);
  lines.push(`- 질문: 기준 SQL ${questions.length}개 × ${repeat}회, 사용자 ${uid}, 나라 ${country}`);
  lines.push(`- 정답 기준: 결과 행 수가 기준 SQL과 같고, 기준 결과 첫 열 값이 모두 들어 있음`);
  lines.push(`- 프롬프트: ${variants.map((v) => `${v} = ${VARIANT_NAME[v]}`).join(', ')}`, '');

  lines.push('## 난이도 × 프롬프트 정확도', '');
  lines.push(`| 프롬프트 | ${levels.join(' | ')} | 전체 | 첫 시도에 성공 | 평균 LLM 시간 |`);
  lines.push(`|---|${levels.map(() => '---').join('|')}|---|---|---|`);
  for (const variant of variants) {
    const vs = rows.filter((r) => r.variant === variant);
    const cells = levels.map((l) => {
      const ls = vs.filter((r) => r.q.level === l);
      return pct(ls.filter((r) => r.cmp?.pass).length, ls.length);
    });
    const avg = Math.round(vs.reduce((s, r) => s + r.res.llmMs, 0) / Math.max(1, vs.length));
    lines.push(`| ${variant} | ${cells.join(' | ')} | ${pct(vs.filter((r) => r.cmp?.pass).length, vs.length)} | ${pct(vs.filter((r) => r.cmp?.pass && r.firstTry).length, vs.length)} | ${avg}ms |`);
  }

  lines.push('', '## 실패 유형', '');
  lines.push('| 프롬프트 | 검사기 거부 후 못 고침 | 실행 오류 | 답할 수 없다고 함 | 결과 다름 |');
  lines.push('|---|---|---|---|---|');
  for (const variant of variants) {
    const vs = rows.filter((r) => r.variant === variant && !r.cmp?.pass);
    const lastStage = (r: Row) => r.res.attempts[r.res.attempts.length - 1]?.stage;
    lines.push(`| ${variant} | ${vs.filter((r) => r.res.status === 'failed' && lastStage(r) === 'validate').length} | ${vs.filter((r) => r.res.status === 'failed' && lastStage(r) !== 'validate').length} | ${vs.filter((r) => r.res.status === 'unanswerable').length} | ${vs.filter((r) => r.res.status === 'ok').length} |`);
  }

  lines.push('', '## 질문별', '');
  lines.push('| # | 난이도 | 질문 | 프롬프트 | 결과 | 행(LLM/기준) | 시도 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of rows) {
    lines.push(`| ${r.q.id} | ${r.q.level} | ${r.q.question} | ${r.variant}${repeat > 1 ? ` #${r.run}` : ''} | ${r.cmp?.pass ? 'PASS' : r.res.status === 'ok' ? 'FAIL' : r.res.status} | ${r.cmp ? `${r.cmp.genRows}/${r.cmp.refRows}` : '-'} | ${r.res.attempts.length} |`);
  }

  // 과제 안내서: 질문별 Reference SQL, LLM 생성 SQL, 실행 결과, 정확성 비교 결과
  lines.push('', '## 질문별 상세 (Reference SQL · 생성 SQL · 실행 결과 · 판정)', '');
  for (const q of questions) {
    const ref = refs.get(q.id)!;
    lines.push(`### #${q.id} [${q.level}] ${q.question}`, '');
    lines.push('**Reference SQL**', '', '```sql', q.reference_sql, '```', '', ...preview(ref.columns, ref.rows), '');
    for (const r of rows.filter((x) => x.q.id === q.id)) {
      lines.push(`**${VARIANT_NAME[r.variant]}${repeat > 1 ? ` #${r.run}` : ''}**: ${verdict(r)}`, '');
      if (r.res.sql) lines.push('```sql', r.res.sql, '```', '');
      if (r.res.status === 'ok') lines.push(...preview(r.res.columns, r.res.rows), '');
    }
  }

  lines.push('', '## 틀린 SQL (시도별)', '');
  for (const r of rows.filter((x) => !x.cmp?.pass)) {
    lines.push(`### #${r.q.id} ${r.q.question} (${r.variant})`, '');
    lines.push(`- 상태: ${r.res.status} · ${r.res.message}`);
    for (const a of r.res.attempts) {
      if (a.sql) lines.push('', '```sql', a.sql, '```');
      if (a.error) lines.push(`- ${a.stage} 오류: ${a.error}`);
    }
    lines.push('', '기준 SQL:', '', '```sql', r.q.reference_sql, '```', '');
  }
  return lines.join('\n');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
