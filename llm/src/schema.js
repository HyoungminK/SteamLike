// LLM이 볼 수 있는 DB 객체 8개와 열 설명.
// db/04_nl2sql_setup.sql 의 GRANT 목록과 같아야 한다. 프롬프트와 SQL 검사기가 함께 쓴다.
export const DB_OBJECTS = [
    {
        name: 'my_owned_game',
        kind: 'view',
        desc: '질문한 사용자(나)가 가진 게임과 플레이시간. 다른 사람 데이터는 보이지 않는다',
        columns: [
            { name: 'steam_app_id', type: 'INT UNSIGNED', desc: '게임 번호 → game.steam_app_id' },
            { name: 'playtime_minutes', type: 'INT UNSIGNED', desc: '총 플레이시간(분). 시간 = /60' },
            { name: 'playtime_2weeks_minutes', type: 'INT UNSIGNED', desc: '최근 2주 플레이시간(분). 0이면 요즘 안 함' },
            // last_played_at 은 뷰에 있지만 LLM에게 보여 주지 않는다.
            // Steam API(rtime_last_played)가 API 키 주인 계정에만 값을 줘서, 다른 사용자는 거의 다 NULL 이다.
            // 이 열로 정렬·조건을 걸면 틀린 답이 나오므로 검사기(validate.ts)에서도 거부한다.
        ],
    },
    {
        name: 'my_wishlist',
        kind: 'view',
        desc: '질문한 사용자(나)의 위시리스트(찜한 게임)',
        columns: [{ name: 'steam_app_id', type: 'INT UNSIGNED', desc: '게임 번호 → game.steam_app_id' }],
    },
    {
        name: 'game',
        kind: 'table',
        desc: '게임 정보. 보유·위시리스트·추천 후보 게임이 들어 있다',
        columns: [
            { name: 'steam_app_id', type: 'INT UNSIGNED PK', desc: 'Steam 게임 번호' },
            { name: 'itad_game_id', type: 'CHAR(36) UNIQUE', desc: 'ITAD 게임 번호 → discounted_game.itad_game_id 와 JOIN (NULL 가능)' },
            { name: 'title', type: 'VARCHAR(255)', desc: '게임 제목 (대부분 영어, 일부 한국어)' },
            { name: 'title_kr', type: 'VARCHAR(255)', desc: '한국어 게임 이름 (NULL 이면 없음). 이름으로 찾을 때 title 과 함께 LIKE 로 본다' },
            { name: 'description', type: 'TEXT', desc: '게임 소개 글 (NULL 가능). 길어서 SELECT 열로 넣지 않는다. 태그·이름으로 안 찾아지는 내용만 LIKE 로 찾는다' },
            { name: 'type', type: 'VARCHAR(20)', desc: "'game', 'dlc' 등" },
            { name: 'mature', type: 'TINYINT(1)', desc: '성인 게임 여부: 1 성인, 0 일반, NULL 모름' },
            { name: 'supports_kr', type: 'TINYINT(1)', desc: '한글 지원 여부: 1 지원, 0 미지원, NULL 모름' },
            { name: 'release_date', type: 'DATE', desc: '출시일 (NULL 가능)' },
            { name: 'banner_url', type: 'VARCHAR(500)', desc: '배너 이미지 주소' },
            { name: 'steam_review_score', type: 'TINYINT UNSIGNED', desc: 'Steam 긍정 평가 비율(%) 0~100 (NULL 가능)' },
            { name: 'steam_review_count', type: 'INT UNSIGNED', desc: 'Steam 리뷰 수 (NULL 가능)' },
            { name: 'itad_checked_at', type: 'DATETIME', desc: '게임 정보를 받은 시각' },
        ],
    },
    {
        name: 'discounted_game',
        kind: 'table',
        desc: '나라별로 지금 할인 중인 게임. game 에 없는 할인(번들 등)도 있어 외래키 없이 itad_game_id 로 JOIN 한다',
        columns: [
            { name: 'country_code', type: 'CHAR(2) PK', desc: "나라 코드 ('KR', 'US' ...)" },
            { name: 'itad_game_id', type: 'CHAR(36) PK', desc: 'ITAD 게임 번호 → game.itad_game_id' },
            { name: 'title', type: 'VARCHAR(255)', desc: '게임 제목' },
            { name: 'title_kr', type: 'VARCHAR(255)', desc: '한국어 게임 이름 (NULL 이면 없음)' },
            { name: 'type', type: 'VARCHAR(20)', desc: "'game', 'dlc' 등" },
            { name: 'description', type: 'TEXT', desc: '게임 소개 글 (NULL 가능). SELECT 열로 넣지 않는다' },
            { name: 'mature', type: 'TINYINT(1)', desc: '성인 게임 여부: 1 성인, 0 일반, NULL 모름' },
            { name: 'supports_kr', type: 'TINYINT(1)', desc: '한글 지원 여부: 1 지원, 0 미지원, NULL 모름' },
            { name: 'regular_price', type: 'DECIMAL(12,2)', desc: '정가 (그 나라 통화)' },
            { name: 'sale_price', type: 'DECIMAL(12,2)', desc: '할인가 (그 나라 통화). "얼마 이하"는 이 열' },
            { name: 'discount_rate', type: 'TINYINT UNSIGNED', desc: '할인율(%) 0~100' },
            { name: 'store_low_price', type: 'DECIMAL(12,2)', desc: 'Steam 역대 최저가. sale_price <= store_low_price 이면 역대 최저가' },
            { name: 'currency', type: 'CHAR(3)', desc: "통화 ('KRW', 'USD' ...)" },
            { name: 'expires_at', type: 'DATETIME', desc: '할인 끝나는 시각 (NULL 가능)' },
            { name: 'image_url', type: 'VARCHAR(500)', desc: '이미지 주소' },
            { name: 'deal_url', type: 'VARCHAR(500)', desc: '상점 링크' },
            { name: 'fetched_at', type: 'DATETIME', desc: '할인 정보를 받은 시각' },
        ],
    },
    {
        name: 'tag',
        kind: 'table',
        desc: '태그(장르·특징). 이름은 영어 (Steam 태그 이름)',
        columns: [
            { name: 'tag_id', type: 'INT UNSIGNED PK', desc: '태그 번호' },
            { name: 'tag_name', type: 'VARCHAR(50) UNIQUE', desc: "영어 태그 이름 ('Strategy', 'Co-op' ...)" },
        ],
    },
    {
        name: 'game_tag',
        kind: 'table',
        desc: '게임과 태그의 연결 (게임 하나에 태그 여러 개)',
        columns: [
            { name: 'steam_app_id', type: 'INT UNSIGNED PK', desc: '→ game.steam_app_id' },
            { name: 'tag_id', type: 'INT UNSIGNED PK', desc: '→ tag.tag_id' },
        ],
    },
    {
        name: 'company',
        kind: 'table',
        desc: '개발사·배급사',
        columns: [
            { name: 'company_id', type: 'INT UNSIGNED PK', desc: '회사 번호' },
            { name: 'company_name', type: 'VARCHAR(255)', desc: '회사 이름' },
        ],
    },
    {
        name: 'game_company',
        kind: 'table',
        desc: '게임과 회사의 연결',
        columns: [
            { name: 'steam_app_id', type: 'INT UNSIGNED PK', desc: '→ game.steam_app_id' },
            { name: 'company_id', type: 'INT UNSIGNED PK', desc: '→ company.company_id' },
            { name: 'role', type: 'VARCHAR(10) PK', desc: "'DEVELOPER' 개발사 | 'PUBLISHER' 배급사" },
        ],
    },
];
/** SQL에서 쓸 수 있는 테이블·뷰 이름 (소문자) */
export const ALLOWED_OBJECTS = new Set(DB_OBJECTS.map((o) => o.name));
