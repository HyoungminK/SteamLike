// 질문 → SQL 만들기 → 검사 → 실행. 검사나 실행에 실패하면 오류를 알려 주고 한 번 더 고치게 한다.
// 게임 목록을 답했으면 결과의 steam_app_id 열을 gameIds(게임 번호 목록)로 따로 뽑아 준다.
// 백엔드는 이 번호로 자기 쪽 게임 카드(제목·그림·가격)를 그릴 수 있다.
import { buildSystemPrompt, repairMessage } from './prompt.ts';
import { validateSql } from './validate.ts';
import { runNl2Sql, SqlExecError } from './run.ts';
/** 게임 번호 열 이름. 프롬프트 규칙에서 이 이름으로 넣게 한다 */
export const GAME_ID_COLUMN = 'steam_app_id';
/** 결과에서 게임 번호 열을 찾는다 (대소문자 무시). 없으면 null */
export function findGameIdColumn(columns) {
    return columns.find((c) => c.toLowerCase() === GAME_ID_COLUMN) ?? null;
}
/** 결과의 게임 번호 열을 숫자 목록으로 뽑는다. 결과 순서 그대로, 중복과 잘못된 값은 뺀다 */
export function extractGameIds(columns, rows) {
    const col = findGameIdColumn(columns);
    if (!col)
        return [];
    const seen = new Set();
    for (const r of rows) {
        const n = Number(r[col]);
        if (Number.isInteger(n) && n > 0)
            seen.add(n);
    }
    return [...seen];
}
/** 게임 목록인데 번호 열을 빠뜨린 결과인가 (제목 열은 있는데 steam_app_id 열이 없음) */
function missingGameIds(columns, rows) {
    return rows.length > 0 && !findGameIdColumn(columns) && columns.some((c) => c.toLowerCase() === 'title');
}
export async function askQuestion(o) {
    const question = o.question.trim();
    const base = { question, sql: null, columns: [], rows: [], gameIds: [], llmMs: 0, dbMs: 0 };
    if (!question)
        return { ...base, status: 'failed', message: '질문이 비어 있습니다', attempts: [] };
    if (question.length > 300)
        return { ...base, status: 'failed', message: '질문은 300자까지입니다', attempts: [] };
    if (!Number.isInteger(o.uid) || o.uid <= 0)
        return { ...base, status: 'failed', message: '사용자 번호가 올바르지 않습니다', attempts: [] };
    const system = buildSystemPrompt(o.variant ?? 'full', { country: o.country, tagNames: o.tagNames });
    const turns = [{ role: 'user', text: question }];
    const attempts = [];
    let llmMs = 0;
    const maxRepairs = o.maxRepairs ?? 1;
    // 게임 목록인데 번호 열이 없어서 다시 요청했을 때, 다시 받은 답이 실패하면 대신 돌려줄 첫 결과
    let fallback = null;
    const useFallback = () => (fallback ? { ...fallback, attempts, llmMs } : null);
    for (let i = 0; i <= maxRepairs; i++) {
        let gen;
        try {
            gen = await o.generator.generate(system, turns);
        }
        catch (e) {
            attempts.push({ sql: null, stage: 'generate', error: e.message, llmMs: 0 });
            const fb = useFallback();
            if (fb)
                return fb;
            return { ...base, status: 'failed', message: `LLM 호출 실패: ${e.message}`, attempts, llmMs };
        }
        llmMs += gen.ms;
        if (!gen.answerable || !gen.sql) {
            attempts.push({ sql: null, stage: 'ok', llmMs: gen.ms });
            const fb = useFallback();
            if (fb)
                return fb;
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
            const result = {
                question, status: 'ok', message: gen.reason, sql: v.sql, columns: r.columns, rows: r.rows,
                gameIds: extractGameIds(r.columns, r.rows), attempts, llmMs, dbMs: r.ms,
            };
            // 게임 목록인데 steam_app_id 열을 빠뜨렸으면, 고칠 기회가 남았을 때 한 번 더 요청한다.
            // 다시 받은 답이 실패해도 이 결과(번호 없이 표만 있음)를 돌려준다
            if (missingGameIds(r.columns, r.rows) && i < maxRepairs && !fallback) {
                attempts.push({ sql: v.sql, stage: 'ok', error: `${GAME_ID_COLUMN} 열이 없어 다시 요청함`, llmMs: gen.ms });
                fallback = { ...result };
                turns.push({ role: 'assistant', text: gen.raw }, { role: 'user', text: repairMessage('gameIds', GAME_ID_COLUMN) });
                continue;
            }
            attempts.push({ sql: v.sql, stage: 'ok', llmMs: gen.ms });
            return result;
        }
        catch (e) {
            if (!(e instanceof SqlExecError))
                throw e; // DB 연결 문제 등은 그대로 올림
            attempts.push({ sql: v.sql, stage: 'execute', error: e.message, llmMs: gen.ms });
            turns.push({ role: 'assistant', text: gen.raw }, { role: 'user', text: repairMessage('execute', e.message) });
        }
    }
    const fb = useFallback();
    if (fb)
        return fb;
    const last = attempts[attempts.length - 1];
    return { ...base, status: 'failed', message: `SQL을 만들지 못했습니다: ${last?.error ?? ''}`, sql: last?.sql ?? null, attempts, llmMs };
}
