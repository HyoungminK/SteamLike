// LLM이 만든 SQL을 실행 전에 검사한다 (llm/README.md 의 규칙).
//   · 문장 하나만 (끝의 ; 하나는 허용)
//   · SELECT 또는 WITH … SELECT 로 시작
//   · 허용한 8개 테이블·뷰(와 SQL 안에서 만든 CTE)만
//   · @ 가 있으면 거부 (SQL 안에서 @app_uid 를 바꾸면 남의 데이터가 보이므로. 04_nl2sql_setup.sql 참고)
//   · 맨 바깥에 LIMIT 이 없으면 붙이고, 너무 크면 줄인다
// 방어는 세 겹이다: ① 이 검사 ② nl2sql 계정 권한(8개 객체 SELECT만) ③ 뷰(my_*)와 실행 시간 제한.
// 이 검사가 뚫려도 ②③이 막지만, @ 조작과 실행 시간 힌트는 DB가 못 막으므로 여기서 반드시 거른다.
import { ALLOWED_OBJECTS } from './schema.ts';
// 문장 맨 앞에는 올 수 없지만 SELECT 뒤에 숨겨 넣을 수 있는 것들. 뒤에 '(' 가 오면 함수(INSERT(), REPLACE())라서 허용
const FORBIDDEN_WORDS = new Set([
    'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'DROP', 'ALTER', 'TRUNCATE', 'RENAME',
    'GRANT', 'REVOKE', 'SET', 'CALL', 'DO', 'HANDLER', 'LOAD', 'LOCK', 'UNLOCK', 'SHARE',
    'INTO', 'OUTFILE', 'DUMPFILE', 'PREPARE', 'EXECUTE', 'DEALLOCATE', 'KILL', 'SHUTDOWN', 'FLUSH',
    'PROCEDURE',
]);
// 실제 테이블 이름. CTE 이름으로 쓰면 범위 밖에서 진짜 테이블을 가리킬 수 있어 막는다
const BASE_TABLES = new Set(['steam_user', 'owned_game', 'wishlist', 'game', 'discounted_game', 'tag', 'game_tag',
    'company', 'game_company', 'my_owned_game', 'my_wishlist']);
// 서버를 붙잡거나 서버 정보를 드러내는 함수
const FORBIDDEN_FUNCS = new Set([
    'SLEEP', 'BENCHMARK', 'GET_LOCK', 'RELEASE_LOCK', 'RELEASE_ALL_LOCKS', 'IS_FREE_LOCK', 'IS_USED_LOCK',
    'LOAD_FILE', 'USER', 'CURRENT_USER', 'SESSION_USER', 'SYSTEM_USER', 'DATABASE', 'SCHEMA', 'VERSION',
    'CONNECTION_ID', 'APP_UID',
]);
const SYSTEM_SCHEMAS = new Set(['information_schema', 'mysql', 'performance_schema', 'sys']);
// 권한은 있지만 값을 믿을 수 없어 쓰지 않게 하는 열. 쓰면 거부하고 이유를 LLM에게 알려 다시 쓰게 한다
const UNRELIABLE_COLUMNS = {
    last_played_at: 'last_played_at 은 쓸 수 없습니다 (Steam이 API 키 주인 계정에만 값을 줘서 대부분 비어 있음). '
        + '최근에 한 게임은 playtime_2weeks_minutes 로 판단하세요',
};
// 이 낱말이 나오면 같은 괄호 깊이의 FROM 목록이 끝난다
const FROM_ENDERS = new Set(['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'WINDOW', 'UNION', 'EXCEPT', 'INTERSECT']);
// 괄호 안에서 FROM 을 쓰는 함수: EXTRACT(DAY FROM x), TRIM(x FROM y), SUBSTRING(x FROM 2)
const FROM_SYNTAX_FUNCS = new Set(['EXTRACT', 'TRIM', 'SUBSTRING', 'SUBSTR']);
/** SQL을 낱말로 나눈다. 따옴표·주석이 닫히지 않으면 오류 */
export function tokenize(sql) {
    const toks = [];
    let i = 0;
    const n = sql.length;
    const push = (type, text, norm = text) => toks.push({ type, text, norm });
    while (i < n) {
        const c = sql[i];
        const c2 = sql.slice(i, i + 2);
        if (/\s/.test(c)) {
            let j = i;
            while (j < n && /\s/.test(sql[j]))
                j++;
            push('ws', sql.slice(i, j));
            i = j;
        }
        else if (c2 === '/*') {
            const end = sql.indexOf('*/', i + 2);
            if (end < 0)
                throw new SqlCheckError('주석(/* */)이 닫히지 않았습니다');
            push('comment', sql.slice(i, end + 2));
            i = end + 2;
        }
        else if (c === '#' || (c2 === '--' && (i + 2 >= n || /\s/.test(sql[i + 2])))) {
            let j = sql.indexOf('\n', i);
            if (j < 0)
                j = n;
            push('comment', sql.slice(i, j));
            i = j;
        }
        else if (c === "'" || c === '"') {
            // 기본 sql_mode 에서는 '…' 와 "…" 모두 문자열. \ 이스케이프와 '' 두 번 쓰기를 처리
            let j = i + 1;
            for (;;) {
                if (j >= n)
                    throw new SqlCheckError('문자열 따옴표가 닫히지 않았습니다');
                if (sql[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (sql[j] === c) {
                    if (sql[j + 1] === c) {
                        j += 2;
                        continue;
                    }
                    break;
                }
                j++;
            }
            push('string', sql.slice(i, j + 1));
            i = j + 1;
        }
        else if (c === '`') {
            let j = i + 1;
            let name = '';
            for (;;) {
                if (j >= n)
                    throw new SqlCheckError('` 따옴표가 닫히지 않았습니다');
                if (sql[j] === '`') {
                    if (sql[j + 1] === '`') {
                        name += '`';
                        j += 2;
                        continue;
                    }
                    break;
                }
                name += sql[j++];
            }
            push('qident', sql.slice(i, j + 1), name.toLowerCase());
            i = j + 1;
        }
        else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
            let j = i;
            while (j < n && /[0-9.eE]/.test(sql[j]))
                j++;
            if (j < n && /[A-Za-z_$]/.test(sql[j])) {
                // 4X 처럼 숫자로 시작하는 낱말
                while (j < n && /[A-Za-z0-9_$]/.test(sql[j]))
                    j++;
                push('word', sql.slice(i, j), sql.slice(i, j).toUpperCase());
            }
            else {
                push('number', sql.slice(i, j));
            }
            i = j;
        }
        else if (/[A-Za-z_$\u0080-￿]/.test(c)) {
            let j = i;
            while (j < n && /[A-Za-z0-9_$\u0080-￿]/.test(sql[j]))
                j++;
            push('word', sql.slice(i, j), sql.slice(i, j).toUpperCase());
            i = j;
        }
        else {
            push('punct', c);
            i++;
        }
    }
    return toks;
}
export class SqlCheckError extends Error {
}
/** LLM 응답에 섞여 오는 ```sql … ``` 같은 마크다운 울타리를 벗긴다 */
export function stripFences(s) {
    const m = s.trim().match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/);
    return (m ? m[1] : s).trim();
}
export function validateSql(input, opts = {}) {
    const maxRows = opts.maxRows ?? 100;
    const errors = [];
    const raw = stripFences(input ?? '');
    if (!raw)
        return { ok: false, errors: ['SQL이 비어 있습니다'] };
    if (raw.length > 8000)
        return { ok: false, errors: ['SQL이 너무 깁니다 (8000자 초과)'] };
    if (raw.includes('@')) {
        errors.push('@ 는 쓸 수 없습니다 (사용자 변수·시스템 변수 금지)');
    }
    let all;
    try {
        all = tokenize(raw);
    }
    catch (e) {
        return { ok: false, errors: [...errors, e.message] };
    }
    for (const t of all) {
        if (t.type === 'comment' && /^\/\*[!+]/.test(t.text)) {
            errors.push('/*! */ 와 /*+ */ 주석은 쓸 수 없습니다 (MySQL이 실행하는 주석)');
        }
    }
    // 주석을 공백으로 바꾼 낱말 목록. 뒤에 LIMIT 을 붙일 때 주석 안으로 들어가지 않게 한다
    const toks = all.map((t) => (t.type === 'comment' ? { type: 'ws', text: ' ', norm: ' ' } : t));
    // 끝의 ; 는 떼고, 중간에 ; 가 있으면 여러 문장
    let last = toks.length - 1;
    while (last >= 0 && (toks[last].type === 'ws' || (toks[last].type === 'punct' && toks[last].text === ';')))
        last--;
    const body = toks.slice(0, last + 1);
    if (body.some((t) => t.type === 'punct' && t.text === ';')) {
        errors.push('SQL은 한 문장만 쓸 수 있습니다 (; 로 여러 문장 금지)');
    }
    if (body.some((t) => t.type === 'punct' && t.text === '?')) {
        errors.push('? 자리표시자는 쓸 수 없습니다');
    }
    const sig = body.filter((t) => t.type !== 'ws');
    if (sig.length === 0)
        return { ok: false, errors: ['SQL이 비어 있습니다'] };
    if (!(sig[0].type === 'word' && (sig[0].norm === 'SELECT' || sig[0].norm === 'WITH'))) {
        errors.push('SELECT 또는 WITH 로 시작하는 조회문만 실행할 수 있습니다');
    }
    // 금지 낱말과 함수
    for (let k = 0; k < sig.length; k++) {
        const t = sig[k];
        if (t.type !== 'word')
            continue;
        const next = sig[k + 1];
        const isCall = next?.type === 'punct' && next.text === '(';
        const prev = sig[k - 1];
        const afterDot = prev?.type === 'punct' && prev.text === '.';
        if (afterDot)
            continue; // t.update 같은 열 이름
        const charsetSet = t.norm === 'SET' && prev?.type === 'word' && prev.norm === 'CHARACTER'; // CAST(x AS CHAR CHARACTER SET utf8mb4)
        if (!isCall && !charsetSet && FORBIDDEN_WORDS.has(t.norm))
            errors.push(`${t.norm} 는 쓸 수 없습니다 (조회만 허용)`);
        if (isCall && FORBIDDEN_FUNCS.has(t.norm))
            errors.push(`${t.norm}() 함수는 쓸 수 없습니다`);
    }
    // 시스템 스키마 접근 (information_schema.tables 같은 것)
    for (let k = 0; k < sig.length - 1; k++) {
        const t = sig[k];
        if ((t.type === 'word' || t.type === 'qident') && SYSTEM_SCHEMAS.has(t.norm.toLowerCase())
            && sig[k + 1].type === 'punct' && sig[k + 1].text === '.') {
            errors.push(`${t.norm.toLowerCase()} 스키마는 볼 수 없습니다`);
        }
    }
    // 믿을 수 없는 열 (o.last_played_at, `last_played_at` 모두)
    for (const t of sig) {
        if (t.type !== 'word' && t.type !== 'qident')
            continue;
        const why = UNRELIABLE_COLUMNS[identName(t)];
        if (why && !errors.includes(why))
            errors.push(why);
    }
    // 테이블 검사
    const ctes = collectCteNames(sig);
    for (const c of ctes) {
        if (BASE_TABLES.has(c))
            errors.push(`WITH 이름으로 테이블 이름(${c})을 쓸 수 없습니다`);
    }
    const tables = new Set();
    checkTables(sig, ctes, tables, errors);
    if (errors.length)
        return { ok: false, errors: [...new Set(errors)] };
    // LIMIT: 맨 바깥(괄호 깊이 0)
    let depth = 0;
    let limitAt = -1;
    for (let k = 0; k < sig.length; k++) {
        const t = sig[k];
        if (t.type === 'punct' && t.text === '(')
            depth++;
        else if (t.type === 'punct' && t.text === ')')
            depth--;
        else if (depth === 0 && t.type === 'word' && t.norm === 'LIMIT')
            limitAt = k;
    }
    const text = body.map((t) => t.text).join('');
    if (limitAt < 0) {
        return { ok: true, sql: `${text}\nLIMIT ${maxRows}`, tables: [...tables], limitAdded: true, limitClamped: false };
    }
    // LIMIT n | LIMIT off, n | LIMIT n OFFSET off  → n 이 maxRows 보다 크면 줄임
    const tail = sig.slice(limitAt + 1);
    const isInt = (t) => !!t && t.type === 'number' && /^\d+$/.test(t.text);
    let countTok;
    if (tail.length === 1 && isInt(tail[0]))
        countTok = tail[0];
    else if (tail.length === 3 && isInt(tail[0]) && isPunct(tail[1], ',') && isInt(tail[2]))
        countTok = tail[2];
    else if (tail.length === 3 && isInt(tail[0]) && tail[1].type === 'word' && tail[1].norm === 'OFFSET' && isInt(tail[2]))
        countTok = tail[0];
    if (!countTok) {
        return { ok: false, errors: ['LIMIT 은 맨 끝에 숫자로만 쓸 수 있습니다 (LIMIT 20, LIMIT 10, 20, LIMIT 20 OFFSET 10)'] };
    }
    if (Number(countTok.text) > maxRows) {
        countTok.text = String(maxRows); // body 와 sig 는 같은 객체를 가리킴
        return { ok: true, sql: body.map((t) => t.text).join(''), tables: [...tables], limitAdded: false, limitClamped: true };
    }
    return { ok: true, sql: text, tables: [...tables], limitAdded: false, limitClamped: false };
}
/** WITH a AS (…), b (x, y) AS (…) 의 a, b. 하위 쿼리 안의 WITH 도 모은다 */
function collectCteNames(sig) {
    const names = new Set();
    for (let k = 0; k < sig.length; k++) {
        if (!(sig[k].type === 'word' && sig[k].norm === 'WITH'))
            continue;
        let p = k + 1;
        if (sig[p]?.type === 'word' && sig[p].norm === 'RECURSIVE')
            p++;
        for (;;) {
            const nameTok = sig[p];
            if (!nameTok || (nameTok.type !== 'word' && nameTok.type !== 'qident'))
                break;
            names.add(identName(nameTok));
            p++;
            if (isPunct(sig[p], '('))
                p = skipParens(sig, p); // 열 이름 목록
            if (!(sig[p]?.type === 'word' && sig[p].norm === 'AS'))
                break;
            p++;
            if (!isPunct(sig[p], '('))
                break;
            p = skipParens(sig, p);
            if (isPunct(sig[p], ',')) {
                p++;
                continue;
            }
            break;
        }
    }
    return names;
}
/** FROM·JOIN·쉼표 뒤 테이블 자리에 온 이름이 허용 목록에 있는지 */
function checkTables(sig, ctes, found, errors) {
    // 괄호 깊이마다: FROM 목록 안인지, FROM 을 쓰는 함수 괄호인지
    const fromActive = [false];
    const fnFrom = [false];
    let depth = 0;
    let expectTable = false;
    for (let k = 0; k < sig.length; k++) {
        const t = sig[k];
        if (expectTable) {
            expectTable = false;
            if (t.type === 'word' && t.norm === 'LATERAL') {
                expectTable = true;
                continue;
            }
            if (isPunct(t, '(')) {
                // 파생 테이블 (SELECT …) x : 안쪽은 아래 깊이 처리에서 검사됨
            }
            else if (t.type === 'word' || t.type === 'qident') {
                const name = identName(t);
                const next = sig[k + 1];
                if (isPunct(next, '.')) {
                    errors.push(`다른 스키마의 테이블(${name}.…)은 쓸 수 없습니다`);
                }
                else if (isPunct(next, '(')) {
                    errors.push(`테이블 함수 ${t.text}() 는 쓸 수 없습니다`);
                }
                else if (name === 'dual') {
                    // SELECT 1 FROM DUAL
                }
                else if (ALLOWED_OBJECTS.has(name)) {
                    found.add(name);
                }
                else if (!ctes.has(name)) {
                    errors.push(`허용되지 않은 테이블: ${t.text} (쓸 수 있는 것: ${[...ALLOWED_OBJECTS].join(', ')})`);
                }
                continue;
            }
            else {
                errors.push('FROM/JOIN 뒤에 테이블 이름이 없습니다');
            }
        }
        if (isPunct(t, '(')) {
            const prev = sig[k - 1];
            depth++;
            fromActive[depth] = false;
            fnFrom[depth] = prev?.type === 'word' && FROM_SYNTAX_FUNCS.has(prev.norm);
        }
        else if (isPunct(t, ')')) {
            depth = Math.max(0, depth - 1);
        }
        else if (isPunct(t, ',')) {
            if (fromActive[depth])
                expectTable = true;
        }
        else if (t.type === 'word') {
            if (t.norm === 'FROM' && !fnFrom[depth]) {
                fromActive[depth] = true;
                expectTable = true;
            }
            else if (t.norm === 'JOIN' || t.norm === 'STRAIGHT_JOIN') {
                fromActive[depth] = true;
                expectTable = true;
            }
            else if (FROM_ENDERS.has(t.norm) || t.norm === 'SELECT') {
                fromActive[depth] = false;
            }
        }
    }
}
function isPunct(t, ch) {
    return !!t && t.type === 'punct' && t.text === ch;
}
function identName(t) {
    return t.type === 'qident' ? t.norm : t.text.toLowerCase();
}
/** sig[p] 가 '(' 일 때 짝이 맞는 ')' 다음 위치 */
function skipParens(sig, p) {
    let d = 0;
    for (let k = p; k < sig.length; k++) {
        if (isPunct(sig[k], '('))
            d++;
        else if (isPunct(sig[k], ')')) {
            d--;
            if (d === 0)
                return k + 1;
        }
    }
    return sig.length;
}
