// askQuestion 흐름 테스트: 가짜 LLM과 가짜 DB 연결로 돈다 (진짜 DB·키 필요 없음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askQuestion } from '../src/nl2sql.ts';

function fakePool(log: string[], failSql?: RegExp) {
  return {
    async getConnection() {
      return {
        async query(q: any, v?: any) {
          const sql = typeof q === 'string' ? q : q.sql;
          log.push(v ? `${sql} [${v}]` : sql);
          if (sql.startsWith('SET')) return [[], []];
          if (failSql && failSql.test(sql)) { const e: any = new Error("Unknown column 'x'"); e.errno = 1054; throw e; }
          return [[{ title: 'A' }, { title: 'B' }], [{ name: 'title' }]];
        },
        release() { log.push('release'); }, destroy() { log.push('destroy'); },
      };
    },
  } as any;
}
function gen(outputs: any[]) {
  let i = 0; const seen: any[] = [];
  return { name: 'fake', seen, async generate(system: string, turns: any[]) { seen.push(turns.map((t) => t.role)); const o = outputs[i++]; return { ...o, raw: JSON.stringify(o), ms: 5 }; } };
}

test('첫 시도 성공: @app_uid 설정·해제, LIMIT 추가', async () => {
  const log: string[] = [];
  const r = await askQuestion({ question: '게임', uid: 1, country: 'KR', pool: fakePool(log), generator: gen([{ answerable: true, sql: 'SELECT title FROM game', reason: 'ok' }]) as any });
  assert.equal(r.status, 'ok'); assert.equal(r.rows.length, 2); assert.match(r.sql!, /LIMIT 100$/);
  assert.deepEqual(log.map((l) => l.split(' ')[0] + (l.includes('@app_uid = ?') ? ' uid' : l.includes('NULL') ? ' null' : '')), ['SET uid', 'SET', 'SELECT', 'SET null', 'release']);
});
test('검사기 거부 → 오류를 알려 주고 고친 SQL로 성공', async () => {
  const g = gen([{ answerable: true, sql: 'SELECT * FROM owned_game', reason: '' }, { answerable: true, sql: 'SELECT steam_app_id FROM my_owned_game', reason: 'fixed' }]);
  const r = await askQuestion({ question: '내 게임', uid: 1, country: 'KR', pool: fakePool([]), generator: g as any });
  assert.equal(r.status, 'ok'); assert.equal(r.attempts.length, 2); assert.equal(r.attempts[0].stage, 'validate');
  assert.deepEqual(g.seen[1], ['user', 'assistant', 'user']);
});
test('실행 오류 → 고침', async () => {
  const log: string[] = [];
  const g = gen([{ answerable: true, sql: 'SELECT x FROM game', reason: '' }, { answerable: true, sql: 'SELECT title FROM game', reason: '' }]);
  const r = await askQuestion({ question: 'q', uid: 1, country: 'KR', pool: fakePool(log, /SELECT x/), generator: g as any });
  assert.equal(r.status, 'ok'); assert.equal(r.attempts[0].stage, 'execute'); assert.match(r.attempts[0].error!, /Unknown column/);
  assert.equal(log.filter((l) => l === 'release').length, 2); assert.equal(log.filter((l) => l.includes('NULL')).length, 2);
});
test('답할 수 없는 질문', async () => {
  const r = await askQuestion({ question: '한국어 지원해?', uid: 1, country: 'KR', pool: fakePool([]), generator: gen([{ answerable: false, sql: null, reason: '언어 정보 없음' }]) as any });
  assert.equal(r.status, 'unanswerable'); assert.equal(r.message, '언어 정보 없음');
});
test('두 번 다 실패', async () => {
  const r = await askQuestion({ question: 'q', uid: 1, country: 'KR', pool: fakePool([]), generator: gen([{ answerable: true, sql: 'DELETE FROM game', reason: '' }, { answerable: true, sql: 'SELECT @app_uid', reason: '' }]) as any });
  assert.equal(r.status, 'failed'); assert.equal(r.attempts.length, 2);
});
test('잘못된 사용자 번호는 실행 안 함', async () => {
  const g = gen([{ answerable: true, sql: 'SELECT title FROM game', reason: '' }]);
  const r = await askQuestion({ question: 'q', uid: 0, country: 'KR', pool: fakePool([]), generator: g as any });
  assert.equal(r.status, 'failed'); assert.equal(g.seen.length, 0);
});
