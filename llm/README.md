# llm

NL2SQL: 질문 → SQL 만들기 → 검사 → 실행 (담당: LLM)

- 실행 전 검사: 문장 하나, SELECT(또는 WITH … SELECT)만, 허용한 8개 테이블·뷰만, `@`가 있으면 거부, LIMIT이 없으면 붙임
- 허용 목록: my_owned_game, my_wishlist, game, discounted_game, tag, game_tag, company, game_company
- 기준 SQL 11개(Level 1·2·3)는 `db/05_tests.sql`의 45~55번에 있다. LLM이 만든 SQL의 결과 행 수를 이것과 비교한다

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.
