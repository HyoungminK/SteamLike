// 질문 하나를 바로 해 보기 (시연·디버깅용)
//   npm run ask -- "친구랑 할 만한 2만원 이하 게임"
//   npm run ask -- "요즘 하는 게임" --uid 2 --variant basic

import 'dotenv/config';
import { parseArgs } from 'node:util';
import { askQuestion, configFromEnv, createGenerator, createNl2SqlPool, dbConfigFromEnv, loadTagNames } from '../src/index.ts';
import type { PromptVariant } from '../src/index.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    uid: { type: 'string', default: process.env.EVAL_UID ?? '1' },
    country: { type: 'string', default: process.env.EVAL_COUNTRY ?? 'KR' },
    variant: { type: 'string', default: 'full' },
  },
});

const question = positionals.join(' ');
if (!question) {
  console.error('사용법: npm run ask -- "질문"');
  process.exit(1);
}

const pool = createNl2SqlPool(dbConfigFromEnv());
try {
  const generator = createGenerator(configFromEnv());
  const res = await askQuestion({
    question, uid: Number(values.uid), country: values.country!, pool, generator,
    variant: values.variant as PromptVariant, tagNames: await loadTagNames(pool),
  });
  console.log(`모델: ${generator.name}\n상태: ${res.status} · ${res.message}`);
  res.attempts.forEach((a, i) => {
    console.log(`\n[시도 ${i + 1}] ${a.stage}${a.error ? ` · ${a.error}` : ''} (${a.llmMs}ms)`);
    if (a.sql) console.log(a.sql);
  });
  if (res.status === 'ok') {
    console.log(`\n결과 ${res.rows.length}행 (DB ${res.dbMs}ms)`);
    console.log(`게임 번호(gameIds): ${res.gameIds.length ? res.gameIds.join(', ') : '없음'}`);
    console.table(res.rows);
  }
} finally {
  await pool.end();
}
