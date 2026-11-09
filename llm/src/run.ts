// 검사를 통과한 SQL을 nl2sql 계정으로 실행한다 (db/04_nl2sql_setup.sql 의 순서 그대로).
//   1) SET @app_uid = <사용자 번호>     → 뷰 my_owned_game, my_wishlist 가 이 사용자 것만 보여 줌
//   2) SET SESSION MAX_EXECUTION_TIME   → 오래 걸리는 SELECT 끊기
//   3) SQL 한 문장
//   4) SET @app_uid = NULL               → 풀에 돌려준 연결을 다음 요청이 쓰더라도 남의 데이터가 안 보이게
// 반드시 nl2sql 계정 풀을 넘긴다. root 계정으로 실행하면 권한 방어가 사라진다.

import mysql from 'mysql2/promise';
import type { Pool, PoolConnection, FieldPacket, RowDataPacket } from 'mysql2/promise';

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export function dbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DbConfig {
  return {
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 3306),
    database: env.DB_NAME ?? 'steamjoa',
    user: env.NL2SQL_DB_USER ?? 'nl2sql',
    password: env.NL2SQL_DB_PASSWORD ?? '',
  };
}

/** nl2sql 계정 전용 연결 풀 */
export function createNl2SqlPool(cfg: DbConfig): Pool {
  return mysql.createPool({
    ...cfg,
    charset: 'utf8mb4',
    multipleStatements: false, // 한 번에 한 문장만 (검사기와 이중 방어)
    connectionLimit: 5,
    decimalNumbers: true,      // DECIMAL 가격을 숫자로
    dateStrings: true,         // DATETIME 을 문자열 그대로 (화면 표시용)
  });
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  ms: number;
}

export class SqlExecError extends Error {
  code?: string;
  errno?: number;
  constructor(message: string, code?: string, errno?: number) {
    super(message);
    this.code = code;
    this.errno = errno;
  }
}

/**
 * @param checkedSql validateSql() 을 통과한 SQL 만 넣는다
 */
export async function runNl2Sql(pool: Pool, uid: number, checkedSql: string, timeoutMs = 3000): Promise<QueryResult> {
  if (!Number.isInteger(uid) || uid <= 0) throw new SqlExecError('사용자 번호가 올바르지 않습니다');
  const conn: PoolConnection = await pool.getConnection();
  let clean = false;
  try {
    await conn.query('SET @app_uid = ?', [uid]);
    await conn.query(`SET SESSION MAX_EXECUTION_TIME = ${Math.max(100, Math.floor(timeoutMs))}`);
    const t0 = Date.now();
    let rows: RowDataPacket[];
    let fields: FieldPacket[];
    try {
      [rows, fields] = (await conn.query({ sql: checkedSql })) as [RowDataPacket[], FieldPacket[]];
    } catch (e) {
      const err = e as { message: string; code?: string; errno?: number };
      const msg = err.errno === 3024 ? `실행 시간 ${timeoutMs}ms 를 넘어 중단했습니다` : err.message;
      throw new SqlExecError(msg, err.code, err.errno);
    }
    const ms = Date.now() - t0;
    await conn.query('SET @app_uid = NULL');
    clean = true;
    return { columns: (fields ?? []).map((f) => f.name), rows: rows.map((r) => ({ ...r })), ms };
  } finally {
    if (!clean) {
      try {
        await conn.query('SET @app_uid = NULL');
        clean = true;
      } catch {
        // 지우지 못한 연결은 풀에 돌려주지 않고 버린다
      }
    }
    if (clean) conn.release();
    else conn.destroy();
  }
}

/** 프롬프트에 넣을 태그 이름 목록 (tag 는 nl2sql 계정이 읽을 수 있는 테이블) */
export async function loadTagNames(pool: Pool): Promise<string[]> {
  const [rows] = (await pool.query('SELECT tag_name FROM tag ORDER BY tag_id')) as [RowDataPacket[], FieldPacket[]];
  return rows.map((r) => String(r.tag_name));
}
