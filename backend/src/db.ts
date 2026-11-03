import 'dotenv/config';
import mysql from 'mysql2/promise';

// DB 연결: 접속 정보는 .env에서만 읽는다
export const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  charset: 'UTF8MB4_0900_AI_CI', // 없으면 @변수 비교에서 'Illegal mix of collations'
  decimalNumbers: true, // 가격을 문자열이 아닌 숫자로
  dateStrings: ['DATE'], // 출시일(DATE)은 'YYYY-MM-DD' 글자로. 시간대(timezone)는 기본값
});
