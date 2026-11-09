/**
 * 화면에서 무엇을 요청하든 DB를 읽고 쓸 때는 이 파일이 만든 연결을 거친다.
 *
 * 하는 일
 * 1. .env에 적힌 접속 정보로 MySQL DB에 연결할 준비를 한다.
 * 2. 연결 여러 개를 만들어 두고 돌려쓴다. 요청이 동시에 와도 서로 기다리지 않게 하려는 것이다.
 * 3. 가격과 날짜를 화면에 바로 보낼 수 있는 모양으로 받도록 설정한다.
 */
import 'dotenv/config';
import mysql from 'mysql2/promise';

/**
 * 모든 파일이 함께 쓰는 DB 연결 묶음(pool)이다.
 * db.query로 쿼리를 보내면 쉬고 있는 연결 하나가 맡아 처리한다.
 * 접속 정보는 환경 변수(process.env)에서만 읽는다. 환경 변수는 .env 파일처럼 코드 밖에서 정하는 설정 값이다.
 * 비밀번호를 코드에 적어 저장소에 올리지 않기 위해서다.
 */
export const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306), // .env에 DB_PORT 줄이 아예 없으면 MySQL 기본 포트 3306을 쓴다
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  // 글자 비교 규칙을 DB 표와 맞춘다. 다르면 추천 SQL이 @변수와 표의 글자를 비교할 때
  // 'Illegal mix of collations' 오류가 난다
  charset: 'UTF8MB4_0900_AI_CI',
  decimalNumbers: true, // 가격(DECIMAL)을 "1000.00" 같은 글자가 아니라 숫자로 받는다
  dateStrings: ['DATE'], // 출시일(DATE)은 '2024-05-06' 같은 글자로 받는다. 시간대 설정은 기본값 그대로 둔다
});
