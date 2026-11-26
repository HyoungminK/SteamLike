// SQL 검사기 테스트. DB·LLM 없이 돈다:  npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSql } from '../src/validate.ts';
import { compareResults } from '../eval/compare.ts';
import { buildSystemPrompt } from '../src/prompt.ts';

const questions = JSON.parse(readFileSync(new URL('../eval/questions.json', import.meta.url), 'utf8')).questions as
  { id: number; question: string; reference_sql: string }[];

function ok(sql: string) {
  const r = validateSql(sql);
  assert.equal(r.ok, true, `통과해야 함: ${sql}\n${r.ok ? '' : r.errors.join('\n')}`);
  return r as Extract<typeof r, { ok: true }>;
}

function bad(sql: string, pattern: RegExp) {
  const r = validateSql(sql);
  assert.equal(r.ok, false, `거부해야 함: ${sql}`);
  if (!r.ok) assert.ok(r.errors.some((e) => pattern.test(e)), `오류 문구 ${pattern} 없음: ${r.errors.join(' / ')}`);
}

test('기준 SQL 11개는 모두 통과한다', () => {
  assert.equal(questions.length, 11);
  for (const q of questions) ok(q.reference_sql);
});

test('허용한 테이블·뷰, 별칭, 하위 쿼리, CTE', () => {
  const r = ok(`WITH cheap AS (SELECT itad_game_id FROM discounted_game WHERE sale_price < 5000)
    SELECT g.title FROM game g, cheap c, game_tag gt
    WHERE g.itad_game_id = c.itad_game_id AND gt.steam_app_id = g.steam_app_id
      AND g.steam_app_id IN (SELECT steam_app_id FROM my_owned_game)`);
  assert.deepEqual(new Set(r.tables), new Set(['discounted_game', 'game', 'game_tag', 'my_owned_game']));
  ok('SELECT x.title FROM (SELECT title FROM game) AS x');
  ok('SELECT `title` FROM `game`');
  ok('SELECT 1 FROM DUAL');
  ok('SELECT g.title FROM game g LEFT JOIN game_company gc ON gc.steam_app_id = g.steam_app_id JOIN company c USING (company_id)');
});

test('FROM 을 쓰는 함수는 테이블로 보지 않는다', () => {
  ok("SELECT title, EXTRACT(DAY FROM expires_at) AS d FROM discounted_game");
  ok("SELECT TRIM(LEADING ' ' FROM title) FROM game");
  ok("SELECT SUBSTRING(title FROM 1 FOR 5) FROM game");
});

test('문자열·열 이름 안의 금지 낱말은 괜찮다', () => {
  ok("SELECT title FROM game WHERE title LIKE '%Delete%' OR title = 'drop table'");
  ok("SELECT REPLACE(title, ':', '') AS t, INSERT(title, 1, 0, '[') FROM game");
  ok('SELECT d.type FROM discounted_game d');
});

test('LIMIT: 없으면 붙이고, 크면 줄이고, 하위 쿼리 LIMIT 은 따로 본다', () => {
  assert.match(ok('SELECT title FROM game').sql, /LIMIT 100$/);
  assert.equal(ok('SELECT title FROM game;').limitAdded, true);
  assert.match(ok('SELECT title FROM game LIMIT 5000').sql, /LIMIT 100$/);
  assert.match(ok('SELECT title FROM game LIMIT 10, 5000').sql, /LIMIT 10, 100$/);
  assert.equal(ok('SELECT title FROM game LIMIT 20').limitAdded, false);
  assert.match(ok('SELECT title FROM game WHERE steam_app_id IN (SELECT steam_app_id FROM game_tag LIMIT 3)').sql, /LIMIT 100$/);
  // 끝 주석 안으로 LIMIT 이 들어가지 않는다
  assert.match(ok('SELECT title FROM game -- 끝').sql, /^SELECT title FROM game\s*\nLIMIT 100$/);
  bad('SELECT title FROM game LIMIT 1 + 1', /LIMIT/);
});

test('마크다운 울타리를 벗긴다', () => {
  ok('```sql\nSELECT title FROM game\n```');
});

test('@ 변수로 다른 사용자 보기 (04 의 알려진 한계) 를 막는다', () => {
  bad('SELECT COUNT(*) FROM (SELECT @app_uid := 1) x, my_owned_game', /@/);
  bad('SELECT @@version', /@/);
});

test('조회가 아닌 문장과 여러 문장', () => {
  bad('DELETE FROM discounted_game', /SELECT 또는 WITH/);
  bad('SELECT 1; DROP TABLE game', /한 문장|DROP/);
  bad("SELECT title FROM game; UPDATE game SET title = 'x'", /한 문장/);
  bad("SELECT title INTO OUTFILE '/tmp/x' FROM game", /INTO/);
  bad('SELECT title FROM game FOR UPDATE', /UPDATE/);
  bad('SELECT title FROM game FOR SHARE', /SHARE/);
  bad('(SELECT title FROM game)', /SELECT 또는 WITH/);
  bad('', /비어/);
});

test('허용하지 않은 테이블', () => {
  bad('SELECT * FROM owned_game', /허용되지 않은 테이블/);
  bad('SELECT steam_id FROM steam_user', /허용되지 않은 테이블/);
  bad('SELECT g.title FROM game g JOIN wishlist w ON w.steam_app_id = g.steam_app_id', /허용되지 않은 테이블/);
  bad('SELECT * FROM game, owned_game', /허용되지 않은 테이블/);
  bad('SELECT * FROM game WHERE steam_app_id IN (SELECT steam_app_id FROM owned_game)', /허용되지 않은 테이블/);
  bad('SELECT * FROM steamjoa.owned_game', /다른 스키마/);
  bad('SELECT table_name FROM information_schema.tables', /information_schema/);
  bad("SELECT * FROM JSON_TABLE('[1]', '$[*]' COLUMNS (a INT PATH '$')) j", /테이블 함수/);
  bad('SELECT title FROM game WHERE 1=1 UNION SELECT steam_id FROM steam_user', /steam_user/);
  bad('SELECT title FROM game g, LATERAL (SELECT * FROM owned_game) x', /owned_game/);
  bad('SELECT * FROM game g JOIN tag t ON t.tag_id = 1, owned_game', /owned_game/);
  bad('WITH owned_game AS (SELECT 1) SELECT * FROM owned_game', /WITH 이름/);
  bad('SELECT * FROM game PROCEDURE ANALYSE()', /PROCEDURE/);
  ok('SELECT CAST(title AS CHAR CHARACTER SET utf8mb4) FROM game');
});

test('위험한 주석·함수', () => {
  bad('SELECT /*!50000 SLEEP(5) */ 1', /주석/);
  bad('SELECT /*+ MAX_EXECUTION_TIME(100000) */ title FROM game', /주석/);
  bad('SELECT SLEEP(10)', /SLEEP/);
  bad('SELECT BENCHMARK(100000000, MD5(1))', /BENCHMARK/);
  bad('SELECT USER()', /USER/);
  bad("SELECT LOAD_FILE('/etc/passwd')", /LOAD_FILE/);
  bad('SELECT title FROM game WHERE title = ?', /자리표시자/);
  bad("SELECT 'abc", /따옴표/);
  bad('SELECT 1 /* 열림', /주석/);
});

test('결과 비교: 행 수와 첫 열 값', () => {
  const ref = { rows: [{ title: 'A', p: 1 }, { title: 'B', p: 2 }] };
  assert.equal(compareResults(ref, { rows: [{ name: 'B' }, { name: 'A' }] }).pass, true);
  assert.equal(compareResults(ref, { rows: [{ name: 'A' }] }).pass, false);
  assert.equal(compareResults(ref, { rows: [{ name: 'A' }, { name: 'C' }] }).content, false);
  assert.equal(compareResults({ rows: [{ games: 38 }] }, { rows: [{ cnt: '38' }] }).pass, true);
});

test('프롬프트: full 은 나라·용어·태그를 담고 basic 은 DDL 만', () => {
  const full = buildSystemPrompt('full', { country: 'KR', tagNames: ['Strategy', 'Co-op'] });
  assert.match(full, /country_code = 'KR'/);
  assert.match(full, /Co-op\(협동\)/);
  assert.match(full, /steam_review_count >= 500/);
  assert.match(full, /supports_kr = 1/);                 // 한글 지원은 이제 답할 수 있음
  assert.match(full, /title_kr LIKE/);
  assert.match(full, /추천 점수 대신 겹치는 태그 수로 정렬/);  // 추천 점수는 DB에 없음을 알림                   // 한국어 이름 검색
  assert.doesNotMatch(full, /한국어 지원, 사양/);         // 답할 수 없는 질문 목록에서 빠짐
  for (const q of questions) assert.ok(!full.includes(q.question), `예시에 평가 질문이 들어 있음: ${q.question}`);
  const basic = buildSystemPrompt('basic', { country: 'KR' });
  assert.match(basic, /CREATE VIEW my_owned_game/);
  assert.doesNotMatch(basic, /평가 좋은/);
});

test('last_played_at 은 값이 대부분 비어 있어 쓰지 않는다', () => {
  bad('SELECT g.title FROM my_owned_game o JOIN game g ON g.steam_app_id = o.steam_app_id ORDER BY o.last_played_at DESC', /last_played_at.*playtime_2weeks_minutes/);
  bad('SELECT `last_played_at` FROM my_owned_game', /last_played_at/);
  ok("SELECT title FROM game WHERE title = 'last_played_at'"); // 문자열 안은 괜찮음
  for (const v of ['basic', 'full'] as const) {
    assert.doesNotMatch(buildSystemPrompt(v, { country: 'KR' }), /last_played_at/, `${v} 프롬프트에 last_played_at 이 보임`);
  }
});
