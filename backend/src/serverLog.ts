/**
 * 화면에서 무엇을 요청하든 서버에 문제가 생기면, 이 파일이 서버 창에 읽기 쉬운 안내 블록을 찍는다.
 * 서버를 켤 때의 DB 확인과, 뒤에서 도는 할인 갱신과 게임 정보 대기열의 오류도 이 파일을 거친다.
 * 팀원이 서버 창만 보고 무엇이 났고, 왜 났고, 어떻게 하면 되는지 알 수 있게 하려는 것이다.
 *
 * 하는 일
 * 1. 오류를 "언제, 어디, 무엇, 원인, 해결, 자세히" 줄로 된 블록으로 찍는다.
 * 2. 자주 나는 원인(MySQL이 꺼짐, DB 비밀번호가 틀림, 표가 없음, ITAD 키가 틀림 등)은 원인과 해결을 우리말로 알려 준다.
 *    목록에 없는 오류는 "백엔드 담당에게 보내 주세요"라고 쓰고, 오류 이름과 설명과 스택(오류가 난 코드 위치)을 붙인다.
 * 3. 같은 원인의 오류가 1분 안에 또 나면 블록을 다시 찍지 않는다. 대신 1분마다 "N번 더 났어요" 한 줄만 찍는다.
 *    추천 SQL의 1690처럼 한 번에 수십 번 나는 오류가 서버 창을 덮지 않게 하려는 것이다.
 * 4. 비밀과 개인 정보는 찍지 않는다. .env의 키와 비밀번호 값, SteamID, MySQL 계정 이름과 DB 이름, SQL 원문이다.
 *    오류 번호, 오류 코드, MySQL이 준 설명 글은 찍는다.
 *
 * 화면에 가는 응답(상태 코드, error, message)은 이 파일과 상관없다. 이 파일은 서버 창에 찍는 일만 한다.
 */

/** 서버 창에 찍을 안내 하나다. key가 같으면 같은 원인으로 보고 1분 안에는 다시 찍지 않는다. */
export type Advice = {
  key: string;
  level?: 'error' | 'notice'; // error는 "서버 오류"(빨강), notice는 할 일이 없거나 저절로 풀리는 "서버 알림"(노랑)이다
  what: string; // 무엇이 났는지
  why: string; // 왜 났는지
  fix: string; // 어떻게 하면 되는지
  detail?: string[]; // 자세히 줄들. 첫 줄은 "자세히:" 뒤에, 나머지는 그 아래에 들여 써서 찍는다
};

// "DB 다시 만들기" 안내다. 여러 원인과 서버를 켤 때의 표 확인(db.ts)이 함께 쓴다
export const REBUILD_DB = 'START_HERE.md의 "DB 다시 만들기"대로 01 → 02 → 04를 다시 실행하세요';
// 모르는 오류일 때의 해결 문구다
const SEND_TO_BACKEND = '이 블록을 통째로 복사해서 백엔드 담당에게 보내 주세요';

// ---- 비밀 가리기
// 서버 창에 찍기 전에 .env의 키와 비밀번호 값이 섞여 있으면 "(이름 값)"으로 바꾼다.
// 여덟 글자보다 짧은 값은 가리지 않는다. 짧은 값은 상관없는 글자와 겹쳐 엉뚱한 곳이 가려지고,
// 가려진 자리로 값을 짐작할 수도 있기 때문이다. 질문하기(ask.ts)의 한 줄도 같은 규칙으로 가린다.
// SteamID(7656119로 시작하는 17자리 숫자)도 가린다
const SECRET_NAMES = ['DB_PASSWORD', 'STEAM_API_KEY', 'ITAD_API_KEY', 'LLM_API_KEY', 'NL2SQL_DB_PASSWORD'];
function hide(text: string): string {
  let out = text;
  for (const name of SECRET_NAMES) {
    const value = process.env[name] ?? '';
    if (value.length >= 8) out = out.split(value).join(`(${name} 값)`);
  }
  return out.replace(/7656119\d{10}/g, '(SteamID 가림)');
}

// MySQL 설명 글 안의 계정 이름과 DB 이름을 가린다. 둘 다 .env의 값(DB_USER, DB_NAME)이기 때문이다.
// 계정 이름이 빈 글자('')면 그대로 둔다. .env를 아예 못 읽었다는 중요한 단서라서다.
// 표 이름 앞에 붙는 DB 이름(예: 'DB이름.game_tag')은 떼어 내고 표 이름만 남긴다.
// 정규식에서 '([^']+)'는 작은따옴표 안의 글자 하나 이상을 뜻한다
function maskSqlMessage(m: string): string {
  const dbName = (process.env.DB_NAME ?? '').trim();
  let out = m
    .replace(/'([^']+)'@'([^']*)'/g, "'(계정)'@'$2'")
    .replace(/Unknown database '[^']*'/, "Unknown database '(DB_NAME에 적은 이름)'")
    .replace(/to database '[^']*'/, "to database '(DB_NAME에 적은 이름)'");
  if (dbName !== '') out = out.split(`'${dbName}.`).join("'").split(`\`${dbName}\`.`).join('');
  return out;
}

// ---- 블록 찍기
// 서버 창이 색을 지원할 때만 제목 줄에 색을 쓴다. 파일로 남기거나 색을 못 쓰는 창이면 글자만 찍는다.
// NO_COLOR 환경 변수가 있으면 색을 쓰지 않는다(색을 끄는 널리 쓰이는 약속이다)
function paint(text: string, level: 'error' | 'notice'): string {
  const colors = !process.env.NO_COLOR && process.stderr.isTTY === true && process.stderr.hasColors?.() === true;
  if (!colors) return text;
  return `${level === 'error' ? '\x1b[1;31m' : '\x1b[1;33m'}${text}\x1b[0m`;
}

// "11-18 14:05:12" 모양의 지금 시각이다. 이 컴퓨터의 시간대(한국 시간)로 적는다
function now(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

// 비밀 가리기(hide)는 오류에서 온 글자(어디, 원인, 자세히)에만 한다. 무엇과 해결은 이 파일에 정해 둔 글이라 비밀이 섞일 수 없다.
// 정해 둔 글까지 가리면, 비밀번호가 안내 글의 낱말과 우연히 같을 때 그 낱말이 "(DB_PASSWORD 값)"으로 바뀌어
// 오히려 비밀번호를 알려 주게 된다
function printBlock(a: Advice, where: string): void {
  const level = a.level ?? 'error';
  const body = [`언제: ${now()}`, `어디: ${hide(where)}`, `무엇: ${a.what}`, `원인: ${hide(a.why)}`, `해결: ${a.fix}`];
  (a.detail ?? []).forEach((d, i) => body.push(i === 0 ? `자세히: ${hide(d)}` : `        ${hide(d)}`));
  const title = paint(`──────── ${level === 'error' ? '서버 오류' : '서버 알림'} ────────`, level);
  console.error([title, ...body, '────────────────────────'].join('\n'));
}

// ---- 같은 원인 묶기
// 같은 원인으로 보는 시간이다. 1분(60,000밀리초)이다
const SAME_MS = 60_000;
// 원인마다 1분 안에 더 난 횟수다. Map은 열쇠(원인)로 값을 바로 찾는 상자다
const recent = new Map<string, { more: number; what: string }>();

// 블록을 찍거나, 1분 안에 같은 원인이 이미 찍혔으면 횟수만 센다.
// 처음 찍은 뒤 1분마다 그동안 더 난 횟수를 한 줄로 알린다. 1분 동안 한 번도 더 나지 않았으면 묶음을 끝내서,
// 그다음에 또 나면 블록을 새로 찍는다.
// setTimeout(..., SAME_MS)는 1분 뒤에 할 일을 맡겨 둔다. unref()는 이 일이 남아 있어도 서버를 끌 때 기다리지 않게 한다
function emit(a: Advice, where: string): void {
  const seen = recent.get(a.key);
  if (seen) {
    seen.more++;
    return;
  }
  printBlock(a, where);
  const entry = { more: 0, what: a.what };
  recent.set(a.key, entry);
  const tick = () => {
    if (entry.more === 0) {
      recent.delete(a.key);
      return;
    }
    console.error(`[${now()}] 위와 같은 오류가 1분 동안 ${entry.more}번 더 났어요: ${a.what}`);
    entry.more = 0;
    setTimeout(tick, SAME_MS).unref();
  };
  setTimeout(tick, SAME_MS).unref();
}

// ---- 원인 알아보기
// 오류에서 원인을 알아보는 데 쓰는 칸들이다. mysql2의 DB 오류에는 code(예: ER_NO_SUCH_TABLE), errno(예: 1146),
// sqlMessage(MySQL이 준 설명 글)가 있다. Node.js의 연결 오류에는 code(예: ECONNREFUSED)와 port가 있다.
// sql 칸(실행하려던 SQL 원문과 값)은 일부러 읽지 않는다
type ErrorLike = { code?: unknown; errno?: unknown; sqlMessage?: unknown; message?: unknown; name?: unknown; stack?: unknown; port?: unknown };

/** 오류 하나의 무엇, 원인, 해결을 정한다. 목록에 없는 오류는 "예상하지 못한 오류"로 정한다. */
export function explain(e: unknown): Advice {
  const err = (typeof e === 'object' && e !== null ? e : {}) as ErrorLike;
  const code = typeof err.code === 'string' ? err.code : '';
  const errno = typeof err.errno === 'number' ? err.errno : null;
  const sqlMessage = typeof err.sqlMessage === 'string' ? maskSqlMessage(err.sqlMessage) : null;
  const message = typeof err.message === 'string' ? err.message : String(e);
  const firstLine = message.split('\n')[0];
  // MySQL이 준 설명 글이 있으면 자세히에 한 줄로 붙인다. 연결 오류의 설명 글에는 .env의 주소가 들어 있어서 오류 코드만 붙인다
  const said = sqlMessage ? [sqlMessage] : code ? [`오류 코드 ${code}`] : [];

  // MySQL에 붙지 못했거나 연결이 끊긴 경우
  if (code === 'ECONNREFUSED') {
    return { key: 'db-refused', what: 'MySQL에 접속하지 못했어요 (ECONNREFUSED)',
      why: 'MySQL이 꺼져 있어요. 또는 backend\\.env의 DB_HOST, DB_PORT가 MySQL 주소와 달라요',
      fix: 'MySQL을 켜세요. Windows 검색에서 "서비스"를 열고 MySQL80을 찾아 "시작"을 누르면 돼요. '
        + '켜져 있는데도 나면 .env의 DB_HOST(보통 localhost)와 DB_PORT(보통 3306)를 확인하세요', detail: said };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { key: 'db-host', what: `MySQL 주소를 찾지 못했어요 (${code})`, why: 'backend\\.env의 DB_HOST에 없는 주소가 적혀 있어요',
      fix: '.env를 DB_HOST=localhost로 고치고 백엔드를 다시 켜세요', detail: said };
  }
  if (code === 'ETIMEDOUT') {
    return { key: 'db-timeout', what: 'MySQL이 대답하지 않아서 접속을 포기했어요 (ETIMEDOUT)',
      why: 'MySQL이 멈춰 있거나, backend\\.env의 DB_HOST가 다른 컴퓨터를 가리켜요',
      fix: 'MySQL이 켜져 있는지, .env의 DB_HOST가 localhost인지 확인하세요', detail: said };
  }
  if (['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'EPIPE', 'PROTOCOL_SEQUENCE_TIMEOUT'].includes(code)) {
    return { key: 'db-lost', what: `MySQL과의 연결이 중간에 끊겼어요 (${code})`, why: 'MySQL이 중간에 꺼졌거나 다시 켜졌어요',
      fix: 'MySQL이 켜져 있는지 확인하세요. 켜져 있으면 다음 요청부터 저절로 다시 붙어요. 계속 나면 백엔드를 껐다 켜세요', detail: said };
  }
  // 백엔드가 포트를 열지 못한 경우
  if (code === 'EADDRINUSE') {
    const port = typeof err.port === 'number' ? err.port : 3000;
    return { key: 'port-in-use', what: `포트 ${port}을 열지 못해서 백엔드가 켜지지 않았어요 (EADDRINUSE)`,
      why: '백엔드가 이미 다른 cmd 창에서 켜져 있어요. 다른 프로그램이 이 포트를 쓰고 있을 수도 있어요',
      fix: '먼저 켜 둔 백엔드 cmd 창을 찾아 Ctrl+C로 끄고 다시 켜세요. 창을 못 찾겠으면 컴퓨터를 다시 시작하세요', detail: said };
  }
  if (code === 'EADDRNOTAVAIL' || code === 'EACCES') {
    return { key: 'host', what: `백엔드를 켤 주소를 열지 못했어요 (${code})`,
      why: 'backend\\.env의 HOST에 이 컴퓨터의 주소가 아닌 값이 적혀 있어요',
      fix: '.env를 HOST=127.0.0.1로 고치거나 HOST 줄을 지우고 다시 켜세요', detail: said };
  }

  // MySQL이 낸 오류. 오류 번호(errno)로 가린다
  if (errno === 1045) {
    const noUser = /''@/.test(String(err.sqlMessage ?? ''));
    const noPassword = /using password: NO/.test(String(err.sqlMessage ?? ''));
    return { key: 'mysql-1045', what: 'MySQL이 백엔드의 접속을 거부했어요 (MySQL 1045)',
      why: noUser ? '백엔드가 .env를 읽지 못했어요. backend 폴더에 .env 파일이 없거나 이름이 .env.txt예요'
        : noPassword ? 'backend\\.env의 DB_PASSWORD가 비어 있어요'
          : 'backend\\.env의 DB_USER나 DB_PASSWORD가 MySQL 계정과 달라요',
      fix: noUser ? 'backend 폴더에 .env가 있는지 보세요. .env.txt면 이름을 .env로 바꾸고 다시 켜세요'
        : '.env의 DB_USER(보통 root)와 DB_PASSWORD(MySQL을 설치할 때 정한 비밀번호)를 고치고 백엔드를 다시 켜세요',
      detail: said };
  }
  if (errno === 1044) {
    return { key: 'mysql-1044', what: '백엔드의 DB 계정이 이 DB를 쓸 권한이 없어요 (MySQL 1044)',
      why: 'backend\\.env의 DB_USER가 root가 아닌, 권한이 모자란 계정이에요', fix: '.env를 DB_USER=root로 고치고 다시 켜세요', detail: said };
  }
  if (errno === 1049) {
    return { key: 'mysql-1049', what: '백엔드가 쓸 DB가 없어요 (MySQL 1049)',
      why: 'DB를 아직 만들지 않았거나, backend\\.env의 DB_NAME이 틀려요',
      fix: 'START_HERE.md 1단계 ①대로 steamjoa DB를 만들고 01부터 실행하세요. 이미 만들었다면 .env의 DB_NAME이 steamjoa인지 확인하세요',
      detail: said };
  }
  if (errno === 1146 && /#sql/i.test(sqlMessage ?? '')) {
    // 표 이름이 #sql로 시작하면 MySQL이 계산 중에 스스로 만든 임시 표다. 우리 DB가 덜 만들어진 것이 아니다
    return { key: 'mysql-1146-tmp', what: '추천 SQL을 실행하다 MySQL 안쪽의 임시 표를 잃어버렸어요 (MySQL 1146)',
      why: 'MySQL 8.0의 버그예요. db/03_recommend.sql을 다른 추천 SQL(예: v5 필터 SQL)로 바꿔 끼웠을 때 났어요',
      fix: 'db/03_recommend.sql을 저장소의 원래 파일로 되돌리세요. GitHub Desktop에서 그 파일을 오른쪽 클릭 → Discard changes', detail: said };
  }
  if (errno === 1146) {
    return { key: 'mysql-1146', what: 'DB에 백엔드가 쓰는 표가 없어요 (MySQL 1146)',
      why: 'DB를 덜 만들었거나, 01_schema.sql을 실행하기 전의 옛 DB예요', fix: REBUILD_DB, detail: said };
  }
  if (errno === 1054) {
    return { key: 'mysql-1054', what: 'DB 표에 코드가 찾는 칸이 없어요 (MySQL 1054)',
      why: '옛 구조로 만든 DB예요. 새 코드가 쓰는 칸이 그 DB에는 아직 없어요', fix: REBUILD_DB, detail: said };
  }
  if (errno === 1267 || errno === 1270 || errno === 1271) {
    return { key: 'mysql-collation', what: `글자 비교 설정이 서로 달라 DB가 글자를 비교하지 못했어요 (MySQL ${errno})`,
      why: 'DB나 표를 만들 때 글자 비교 설정(콜레이션)이 서로 다르게 만들어졌어요', fix: REBUILD_DB, detail: said };
  }
  if (errno === 1690) {
    return { key: 'mysql-1690', level: 'notice', what: '추천 SQL이 어떤 게임의 점수를 계산하다 숫자가 범위를 넘었어요 (MySQL 1690)',
      why: '추천 SQL의 알려진 문제예요. Steam 평점이 50% 미만인 게임에서 나요',
      fix: '할 일 없어요. 그 게임의 매칭 점수만 비어 나오고 나머지는 정상이에요. 추천 SQL 담당이 고칠 예정이에요', detail: said };
  }
  if (errno === 1064) {
    return { key: 'mysql-1064', what: 'SQL 문장에 문법 오류가 있어요 (MySQL 1064)', why: '최근에 고친 SQL 파일에 틀린 곳이 있어요',
      fix: '최근에 고친 SQL 파일(db/03_recommend.sql 등)을 확인하세요. 모르겠으면 GitHub Desktop에서 그 파일의 변경을 되돌리세요(Discard changes)',
      detail: said };
  }
  // 추천 SQL 파일의 모양이 백엔드가 기대하는 것과 다를 때 recommendSql.ts가 던지는 오류다.
  // WITH 줄이 없음, SET 줄이 이상하거나 실행되지 않음, 쓰려는 변수가 없음, 결과 칸 빠짐이 여기 든다.
  // 설명은 대부분 "03_recommend.sql…"로 시작하지만, WITH 줄이 없을 때는 파일 경로 전체(예: C:\dev\SteamLike\db\03_recommend.sql)로
  // 시작한다. 그래서 앞의 경로를 떼고 파일 이름부터 본다. 원인 줄에도 경로를 뺀 설명을 적는다.
  // 정규식은 줄 맨 앞의 드라이브(C:)와 폴더 이름들(\나 /로 끝남)을 찾는다. 폴더 이름에는 :와 '가 없어야 해서,
  // "ENOENT: … '…03_recommend.sql'"처럼 설명 중간에 경로가 나오는 오류는 여기 들지 않는다
  const sqlFileError = firstLine.replace(/^(?:[A-Za-z]:)?[\\/]?(?:[^\\/\n:']+[\\/])*(?=03_recommend\.sql)/, '');
  if (sqlFileError.startsWith('03_recommend.sql')) {
    return { key: `recommend-sql:${sqlFileError}`, what: '추천 SQL 파일(db/03_recommend.sql)이 백엔드가 기대하는 모양이 아니에요',
      why: sqlFileError, fix: '최근에 db/03_recommend.sql을 바꿨다면 원래 파일로 되돌리세요. 새 추천 SQL을 넣는 중이면 이 블록을 추천 SQL 담당과 백엔드 담당에게 보내 주세요' };
  }

  // 목록에 없는 오류. 원인을 찾을 수 있게 이름, 설명, 스택을 붙인다. 스택은 앞의 여덟 줄만 붙인다
  const name = typeof err.name === 'string' ? err.name : 'Error';
  const stack = typeof err.stack === 'string' ? err.stack.split('\n').slice(1, 9).map((l) => l.trim()) : [];
  if (errno !== null && errno > 0) {
    return { key: `mysql-${errno}`, what: `DB가 오류를 냈어요 (MySQL ${errno})`, why: '자주 나는 원인 목록에 없는 DB 오류예요',
      fix: SEND_TO_BACKEND, detail: [`${code} · ${sqlMessage ?? firstLine}`, ...stack] };
  }
  return { key: `unknown:${name}:${firstLine}`, what: '예상하지 못한 오류예요', why: '아직 원인을 모르는 오류예요',
    fix: SEND_TO_BACKEND, detail: [`오류 이름: ${name}`, `설명: ${firstLine}`, ...stack] };
}

/**
 * 오류 하나를 서버 창에 블록으로 찍는다. where는 어디서 났는지다(예: "GET /users/3/recommendations", "할인 갱신").
 * reply를 주면 "어디" 줄 끝 괄호 안에 그다음 어떻게 했는지를 붙인다.
 * 예를 들어 "화면에는 500 SERVER_ERROR로 답함"이나 "다음 차례에 다시 함"이다.
 */
export function reportError(e: unknown, where: string, reply?: string): void {
  emit(explain(e), reply ? `${where} (${reply})` : where);
}

/** 원인을 이미 아는 문제를 블록으로 찍는다. 서버를 켤 때 표가 빠진 것을 알릴 때처럼 오류 객체가 없을 때 쓴다. */
export function reportProblem(a: Advice, where: string): void {
  emit(a, where);
}

/**
 * ITAD나 Steam에 물었다가 실패한 까닭(why, 예: "응답 401", "3쪽 응답 429", "응답 없음")을 알아보고,
 * 아는 원인(키가 틀림, 너무 자주 물음, 대답이 없음)이면 블록을 찍는다. 모르는 까닭이면 아무것도 찍지 않는다.
 * 실패를 알리는 한 줄은 대개 부르는 쪽이 이 블록 뒤에 따로 찍는다. 이 블록은 그 까닭과 해결을 덧붙인다.
 * errors.ts의 502 STEAM_ERROR는 그 한 줄 없이 이 블록만 찍는다.
 * usesKey가 false면 키 없이 묻는 주소(Steam 상점 GetItems)라서, 401이나 403을 받아도 키 탓으로 알리지 않는다
 */
export function reportService(service: 'ITAD' | 'Steam', why: string, where: string, usesKey = true): void {
  const keyName = service === 'ITAD' ? 'ITAD_API_KEY' : 'STEAM_API_KEY';
  const subject = service === 'ITAD' ? 'ITAD가' : 'Steam이'; // 우리말 조사를 이름에 맞춘다
  const status = /응답 (\d{3})/.exec(why)?.[1] ?? null;
  const detail = [`받은 결과: ${why}`];
  if (usesKey && (/키 확인 필요/.test(why) || status === '401' || status === '403')) {
    emit({ key: `${service}-key`, what: `${subject} API 키를 받아 주지 않았어요 (${status ?? '401·403'})`,
      why: `backend\\.env의 ${keyName}가 틀렸거나 쓸 수 없는 키예요` + (service === 'ITAD' ? '. ITAD 계정의 이메일 인증을 안 했을 때도 이렇게 나요' : ''),
      fix: `${keyName}를 다시 복사해 넣고 백엔드를 다시 켜세요. 받는 곳은 START_HERE.md 3단계 ①이에요`, detail }, where);
    return;
  }
  if (status === '429') {
    emit({ key: `${service}-429`, level: 'notice', what: `${service}에 너무 자주 물어서 잠시 막혔어요 (429)`, why: '짧은 시간에 요청이 많았어요',
      fix: '할 일 없어요. 잠시 뒤 저절로 다시 해요' + (service === 'ITAD' ? '. 자주 나면 ITAD 계정의 이메일 인증을 했는지 확인하세요' : ''), detail }, where);
    return;
  }
  if (/응답 없음/.test(why) || (status !== null && status.startsWith('5'))) {
    emit({ key: `${service}-down`, level: 'notice', what: `${subject} 대답하지 않았어요 (${status ?? '응답 없음'})`,
      why: '인터넷이 끊겼거나 그쪽 서버에 문제가 있어요', fix: '인터넷 연결을 확인하세요. 그쪽 문제면 할 일 없어요. 잠시 뒤 저절로 다시 해요', detail }, where);
  }
}
