import 'dotenv/config';
import express from 'express';
import mysql from 'mysql2/promise';

// DB 연결: 값은 .env에서 읽는다
const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  decimalNumbers: true, // 가격을 문자열이 아닌 숫자로
});

const app = express();

// 서버가 살아 있는지
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// 할인 목록: 할인율 높은 순 (예: /deals?limit=5)
app.get('/deals', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 20), 100);
  const [rows] = await db.query(
    `SELECT title, sale_price, discount_rate, expires_at
       FROM discounted_game
      WHERE country_code = 'KR'
      ORDER BY discount_rate DESC
      LIMIT ?`,
    [limit],
  );
  res.json(rows);
});

app.listen(3000, () => console.log('백엔드 실행 중: http://localhost:3000/deals'));
