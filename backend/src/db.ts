/**
 * 화면에서 무엇을 요청하든 DB를 읽고 쓸 때는 이 파일이 만든 연결을 거친다.
 *
 * 하는 일
 * 1. .env에 적힌 접속 정보로 MySQL DB에 연결할 준비를 한다.
 * 2. 연결 여러 개를 만들어 두고 돌려쓴다. 요청이 동시에 와도 서로 기다리지 않게 하려는 것이다.
 * 3. 가격과 날짜를 화면에 바로 보낼 수 있는 모양으로 받도록 설정한다.
 * 4. 서버를 켤 때 DB에 접속되는지, 백엔드가 쓰는 표 9개가 다 있는지 확인한다. 문제가 있으면 서버 창에 안내 블록을 찍는다.
 */
import 'dotenv/config';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { REBUILD_DB, reportError, reportProblem } from './serverLog';

/**
 * 모든 파일이 함께 쓰는 DB 연결 묶음(pool)이다.
 * db.query로 쿼리를 보내면 쉬고 있는 연결 하나가 맡아 처리한다.
 * 접속 정보는 환경 변수에서만 읽는다. 비밀번호를 코드에 적어 저장소에 올리지 않기 위해서다.
 */
export const db = mysql.createPool({
  host: process.env.DB_HOST,
  // .env에 DB_PORT 줄이 없거나 DB_PORT= 처럼 값이 비어 있으면 MySQL 기본 포트 3306을 쓴다.
  // ||는 왼쪽이 빈 글자('')면 오른쪽 값을 쓴다는 뜻이다. 빈 글자를 그대로 숫자로 바꾸면 0이 된다.
  // mysql2도 0을 받으면 3306으로 바꿔 주지만, 그 동작에 기대지 않고 여기서 바로 정해 둔다
  port: Number((process.env.DB_PORT ?? '').trim() || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  // 글자 비교 규칙을 DB 표와 맞춘다. 다르면 추천 SQL이 @변수와 표의 글자를 비교할 때
  // 'Illegal mix of collations' 오류가 난다
  charset: 'UTF8MB4_0900_AI_CI',
  decimalNumbers: true, // 가격(DECIMAL)을 "1000.00" 같은 글자가 아니라 숫자로 받는다
  dateStrings: ['DATE'], // 출시일(DATE)은 '2024-05-06' 같은 글자로 받는다. 시간대 설정은 기본값 그대로 둔다
});

// 백엔드가 쓰는 표 9개다. 모두 db/01_schema.sql이 만든다
const TABLES = ['steam_user', 'game', 'owned_game', 'wishlist', 'discounted_game', 'company', 'game_company', 'tag', 'game_tag'];

/**
 * 서버를 켠 직후 index.ts가 한 번 부른다. DB에 SELECT 1로 접속해 보고, 표 9개가 다 있는지 information_schema로 확인한다.
 * information_schema는 MySQL이 스스로 들고 있는 "DB 안내판"이다. 어떤 DB에 어떤 표가 있는지 적혀 있다.
 * 문제가 있으면 서버 창에 안내 블록을 찍지만 서버는 끄지 않는다. 고친 뒤 백엔드를 다시 켜면 된다.
 * 문제가 없으면 "DB 연결 확인: 표 9개 모두 있음" 한 줄만 찍는다.
 */
export async function checkDbOnStart(): Promise<void> {
  const where = '서버를 켤 때 DB 확인';
  const keepRunning = '서버는 켜 둠. 고친 뒤 백엔드를 다시 켜세요';
  try {
    await db.query('SELECT 1');
    if ((process.env.DB_NAME ?? '').trim() === '') {
      reportProblem({ key: 'db-no-name', what: '백엔드가 쓸 DB 이름이 정해지지 않았어요', why: 'backend\\.env의 DB_NAME이 비어 있어요',
        fix: '.env에 DB_NAME=steamjoa를 넣고 백엔드를 다시 켜세요' }, `${where} (${keepRunning})`);
      return;
    }
    // DATABASE()는 지금 쓰는 DB의 이름이다. Windows의 MySQL은 표 이름을 소문자로 다루지만, 혹시 몰라 LOWER로 소문자로 맞춘다
    const [rows] = await db.query<RowDataPacket[]>(
      'SELECT LOWER(TABLE_NAME) AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
    );
    const have = new Set(rows.map((r) => String(r.name)));
    const missing = TABLES.filter((t) => !have.has(t));
    if (missing.length === 0) {
      console.log(`DB 연결 확인: 표 ${TABLES.length}개 모두 있음`);
      return;
    }
    reportProblem({ key: 'db-missing-tables', what: `DB에 백엔드가 쓰는 표 ${TABLES.length}개 중 ${missing.length}개가 없어요`,
      why: 'DB를 덜 만들었거나, 01_schema.sql을 실행하기 전의 옛 DB예요. 이대로면 그 표를 쓰는 화면이 500 오류를 받아요',
      fix: REBUILD_DB, detail: [`없는 표: ${missing.join(', ')}`] }, `${where} (${keepRunning})`);
  } catch (e) {
    reportError(e, where, keepRunning);
  }
}
