-- 스팀조아 더미 데이터 (MySQL 8.0 · utf8mb4) · 02_dummy_data.sql
-- 체험판 페이지와 같은 예시 데이터입니다. 게임·회사 이름, 가격, SteamID, ITAD 번호는 모두 지어낸 값이에요.
-- Steam AppID는 실제 게임과 겹치지 않도록 9000000번대를 씁니다.
--
-- 넣는 법: 01_schema.sql로 테이블을 새로 만든 다음 이 파일을 실행하세요.
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < 01_schema.sql
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < 02_dummy_data.sql
-- 시각 값(할인 종료, 수집 시각, 마지막 플레이 등)은 넣는 순간의 NOW()로 계산합니다.
-- 며칠 지나 할인 종료 시각이 지나면 다시 넣으세요.
--
-- 들어 있는 것
--   steam_user      5명 (1 전략 위주 · 2 로그라이크 위주 · 3 비공개 프로필 · 4 협동 생존 위주 · 5 경영·퍼즐 위주)
--   game            91개 (88개는 게임 정보까지 채움, 3개는 채우기 전) · 검증 기준(긍정 80%·리뷰 500개) 통과 69개
--   tag · game_tag  50개 · 617행 (태그 이름은 ITAD가 주는 영어 이름, 주석에 화면용 한국어 이름)
--   company · game_company  20곳 · 176행
--   owned_game · wishlist   49행 · 21행
--   discounted_game 89행 (한국 75 · 미국 14)
--
-- 테스트에 쓰기 좋은 예외 데이터
--   · 할인 게임에만 있고 게임에는 없는 행 8개 (DLC·번들·평가 기준 미달): 외래키 없이 독립인 이유
--   · 검증 기준 미달: 'Northwatch Tactics'는 긍정 97%지만 리뷰 180개 (그 밖에 긍정 80% 미만 게임 여럿)
--   · 개발과 배급을 같은 회사가 한 게임 44개: game_company에 같은 회사가 두 역할로 들어감
--   · 3번 사용자는 보유·위시리스트가 없음 (비공개 프로필)
--   · 4번 사용자의 게임 3개는 itad_checked_at이 NULL (게임 정보 채우기 대기열), 그중 1개는 itad_game_id도 NULL
--   · 같은 게임의 한국·미국 할인 행 (기본키가 국가 + ITAD 번호인 이유)
--   · 종료일 없는 할인(expires_at NULL), 미국 행 일부는 역대 최저가 정보 없음(store_low_price NULL)
--   · 플레이 시간 0분인 보유 게임 (취향 계산에서 빠짐)
--
-- 칼럼마다 어느 API의 어떤 값이 들어가는지 (값은 지어냈지만 형식은 실제 응답에 맞춤)
--   steam_user.nickname           Steam GetPlayerSummaries의 personaname (Steam 닉네임) → 더미는 줄 끝 주석의 별명
--   steam_user.profile_url        Steam GetPlayerSummaries의 profileurl (Steam 프로필 주소)
--   game.steam_app_id, title      Steam GetOwnedGames의 appid, name / ITAD Game Info의 appid, title
--   game.itad_game_id             ITAD Lookup(Steam AppID → ITAD 번호), UUID 형식
--   game.type, release_date       ITAD Game Info의 type(game · dlc · package 등), releaseDate(YYYY-MM-DD)
--   game.steam_review_score/count ITAD Game Info의 reviews 중 Steam 항목(긍정 %, 리뷰 수)
--   game.banner_url               ITAD Game Info의 assets 배너 주소 → 더미에서는 NULL
--   game.itad_checked_at          게임 정보를 받아 온 시각 (우리 서버가 기록, NULL이면 아직 안 받음)
--   tag, game_tag                 ITAD Game Info의 tags (영어 문자열 배열)
--   company, game_company         ITAD Game Info의 developers, publishers
--                                 company_id는 ITAD가 주는 회사 번호(id). 더미는 1~20을 지어냄 (공식 예시: Paradox Interactive = 84)
--   owned_game                    Steam GetOwnedGames의 playtime_forever, playtime_2weeks(분), rtime_last_played
--                                 최근 2주에 안 한 게임은 playtime_2weeks가 응답에 없어서 0, 한 번도 안 했으면 last_played_at NULL
--   wishlist                      Steam IWishlistService/GetWishlist의 appid
--   discounted_game               ITAD Deals의 id, title, type, 할인가·정가·할인율·Steam 최저가·통화·종료 시각·링크
--                                 deal_url은 example.com 가짜 주소 (05_tests.sql은 이 주소로 더미 데이터인지 알아봄), image_url은 NULL

SET NAMES utf8mb4;
START TRANSACTION;

INSERT INTO steam_user (user_id, steam_id, nickname, profile_url, preferred_country, last_library_synced_at) VALUES
  (1, '76561198000000001', '전략 마니아', 'https://steamcommunity.com/profiles/76561198000000001/', 'KR', NOW() - INTERVAL 12 MINUTE), -- 전략 마니아
  (2, '76561198000000002', '로그라이크 탐험가', 'https://steamcommunity.com/profiles/76561198000000002/', 'KR', NOW() - INTERVAL 95 MINUTE), -- 로그라이크 탐험가
  (3, '76561198000000003', '비공개 프로필', 'https://steamcommunity.com/profiles/76561198000000003/', 'KR', NOW() - INTERVAL 300 MINUTE), -- 비공개 프로필
  (4, '76561198000000004', '협동 생존러', 'https://steamcommunity.com/profiles/76561198000000004/', 'KR', NOW() - INTERVAL 40 MINUTE), -- 협동 생존러
  (5, '76561198000000005', '느긋한 경영러', 'https://steamcommunity.com/profiles/76561198000000005/', 'KR', NOW() - INTERVAL 1440 MINUTE); -- 느긋한 경영러

INSERT INTO company (company_id, company_name) VALUES
  (1, 'Northwind Games'),
  (2, 'Ironleaf Studio'),
  (3, 'Hexgate Interactive'),
  (4, 'Meteor Arts'),
  (5, 'Bluefin Publishing'),
  (6, 'Starling Publishing'),
  (7, 'Paper Boat'),
  (8, 'Coldpine Works'),
  (9, 'Bonfire Collective'),
  (10, 'Studio Kumo'),
  (11, 'Little Gambit'),
  (12, 'Moonhaven'),
  (13, 'Ashgrove Entertainment'),
  (14, 'Tidy Tiles'),
  (15, 'Harborlight'),
  (16, 'Pixel Harbor'),
  (17, 'Rustbucket'),
  (18, 'Quiet Room'),
  (19, 'Vanguard Labs'),
  (20, 'Lowlight');

INSERT INTO tag (tag_id, tag_name) VALUES
  (1, 'Strategy'), -- 전략
  (2, '4X'), -- 4X
  (3, 'Base Building'), -- 기지 건설
  (4, 'Resource Management'), -- 자원 관리
  (5, 'Turn-Based'), -- 턴제
  (6, 'Singleplayer'), -- 싱글플레이
  (7, 'Simulation'), -- 시뮬레이션
  (8, 'Indie'), -- 인디
  (9, 'Grand Strategy'), -- 대전략
  (10, 'Survival'), -- 생존
  (11, 'City Builder'), -- 도시 건설
  (12, 'Turn-Based Tactics'), -- 턴제 전술
  (13, 'Fantasy'), -- 판타지
  (14, 'Action'), -- 액션
  (15, 'Casual'), -- 캐주얼
  (16, 'Co-op'), -- 협동
  (17, 'Crafting'), -- 제작
  (18, 'Open World'), -- 오픈 월드
  (19, 'Exploration'), -- 탐험
  (20, 'Multiplayer'), -- 멀티플레이
  (21, 'Adventure'), -- 어드벤처
  (22, 'Sandbox'), -- 샌드박스
  (23, 'Roguelike'), -- 로그라이크
  (24, 'Deckbuilding'), -- 덱 빌딩
  (25, 'Card Game'), -- 카드 게임
  (26, 'Replay Value'), -- 리플레이성
  (27, 'Pixel Graphics'), -- 픽셀 그래픽
  (28, 'Difficult'), -- 어려움
  (29, 'RPG'), -- RPG
  (30, 'Choices Matter'), -- 선택이 중요
  (31, 'Party-Based RPG'), -- 파티 기반
  (32, 'Story Rich'), -- 스토리 중심
  (33, 'Management'), -- 경영
  (34, 'Cozy'), -- 느긋함
  (35, 'Cute'), -- 아기자기
  (36, 'Relaxing'), -- 편안함
  (37, 'Platformer'), -- 플랫포머
  (38, '2D'), -- 2D
  (39, 'Metroidvania'), -- 메트로배니아
  (40, 'Dark'), -- 어두운
  (41, 'Puzzle'), -- 퍼즐
  (42, 'Short'), -- 짧은 플레이
  (43, 'FPS'), -- FPS
  (44, 'Competitive'), -- 경쟁
  (45, 'PvP'), -- PvP
  (46, 'Shooter'), -- 슈팅
  (47, 'Horror'), -- 공포
  (48, 'First-Person'), -- 1인칭
  (49, 'Atmospheric'), -- 분위기 있는
  (50, 'Psychological Horror'); -- 심리 스릴러

INSERT INTO game (steam_app_id, itad_game_id, title, type, release_date, banner_url,
                  steam_review_score, steam_review_count, itad_checked_at) VALUES
  (9000010, '019066af-0736-7127-b884-00009e3779b1', 'Iron Crown: Dominion', 'game', '2015-01-01', NULL, 91, 5802, NOW() - INTERVAL 1 DAY), -- 전략
  (9000020, '01900e2d-10a7-719c-8601-00003c6ef362', '별빛 개척지', 'game', '2018-08-14', NULL, 94, 872, NOW() - INTERVAL 8 DAY), -- 전략
  (9000030, '0190d9d4-9f85-7440-ae7c-0000daa66d13', 'Hexfall Empires', 'game', '2018-03-27', NULL, 77, 1656, NOW() - INTERVAL 15 DAY), -- 전략
  (9000040, '01902fd8-f3b3-7549-8119-000078dde6c4', '강철 평원 1914', 'game', '2015-10-12', NULL, 83, 1148, NOW() - INTERVAL 22 DAY), -- 전략
  (9000050, '01906929-d5d2-73f9-b5d7-000017156075', 'Deepcore Colony', 'game', '2020-05-25', NULL, 86, 1761, NOW() - INTERVAL 29 DAY), -- 전략
  (9000060, '0190c1dd-6b4c-7a07-8455-0000b54cda26', '제국의 항로', 'game', '2014-12-10', NULL, 92, 1005, NOW() - INTERVAL 6 DAY), -- 전략
  (9000070, '0190e960-28e0-70fa-b786-0000538453d7', 'Ember Kingdoms', 'game', '2019-07-23', NULL, 94, 21400, NOW() - INTERVAL 13 DAY), -- 전략
  (9000080, '01909261-6171-7bbe-aa9a-0000f1bbcd88', 'Saltmarsh Settlers', 'game', '2024-02-08', NULL, 87, 6590, NOW() - INTERVAL 20 DAY), -- 전략
  (9000090, '0190301e-c150-73ad-b9cd-00008ff34739', 'Northwatch Tactics', 'game', '2023-09-21', NULL, 97, 180, NOW() - INTERVAL 27 DAY), -- 전략
  (9000100, '0190d945-3be2-794e-bd4b-00002e2ac0ea', '레드 메사 개척기', 'game', '2022-04-06', NULL, 91, 3301, NOW() - INTERVAL 4 DAY), -- 전략
  (9000110, '01909551-5102-754f-b3f7-0000cc623a9b', 'Frostline Dominion', 'game', '2025-11-19', NULL, 92, 12800, NOW() - INTERVAL 11 DAY), -- 전략
  (9000120, '0190041e-7c30-7594-a9cf-00006a99b44c', '왕좌의 지도', 'game', '2020-06-04', NULL, 93, 3181, NOW() - INTERVAL 18 DAY), -- 전략
  (9000130, '0190835a-5d03-79fc-ba64-000008d12dfd', 'Brass & Steam Republic', 'game', '2024-01-17', NULL, 90, 1878, NOW() - INTERVAL 25 DAY), -- 전략
  (9000140, '019048de-3d82-7e95-b8c6-0000a708a7ae', 'Tidecaller Empires', 'game', '2024-08-02', NULL, 88, 2974, NOW() - INTERVAL 2 DAY), -- 전략
  (9000150, '01903b8d-0df4-7dc0-9cd9-00004540215f', '황무지 정착민', 'game', '2025-03-15', NULL, 98, 9518, NOW() - INTERVAL 9 DAY), -- 전략
  (9000160, '0190603c-a522-7361-8edc-0000e3779b10', 'Starward Colonies', 'game', '2018-10-28', NULL, 90, 4427, NOW() - INTERVAL 16 DAY), -- 전략
  (9000170, '0190ec31-1c27-7e3f-a78d-000081af14c1', '콜드 하버 생존기', 'game', '2022-05-13', NULL, 85, 3113, NOW() - INTERVAL 23 DAY), -- 생존
  (9000180, '01901674-ed13-789d-8a7d-00001fe68e72', 'Driftwood Isles', 'game', '2016-12-26', NULL, 82, 967, NOW() - INTERVAL 30 DAY), -- 생존
  (9000190, '019000a5-88da-7327-88d1-0000be1e0823', 'Ashen Frontier', 'game', '2019-07-11', NULL, 79, 19460, NOW() - INTERVAL 7 DAY), -- 생존
  (9000200, '01903014-20b8-74a9-9e43-00005c5581d4', '얼음 아래 마을', 'game', '2021-02-24', NULL, 83, 350, NOW() - INTERVAL 14 DAY), -- 생존
  (9000210, '01901012-f51f-71f1-9400-0000fa8cfb85', 'Verdant Ruins', 'game', '2018-09-09', NULL, 94, 390, NOW() - INTERVAL 21 DAY), -- 생존
  (9000220, '01909711-ef14-767f-a102-000098c47536', 'Lantern Woods', 'game', '2019-04-22', NULL, 91, 6400, NOW() - INTERVAL 28 DAY), -- 생존
  (9000230, '0190ccab-71a8-7527-ba08-000036fbeee7', '붉은 사막의 밤', 'game', '2019-11-07', NULL, 81, 10252, NOW() - INTERVAL 5 DAY), -- 생존
  (9000240, '01907e58-68a0-7632-8265-0000d5336898', 'Wildbloom Camp', 'game', '2016-06-20', NULL, 88, 5325, NOW() - INTERVAL 12 DAY), -- 생존
  (9000250, '01904ffd-c4bd-75bf-ad42-0000736ae249', 'Stormcairn', 'game', '2016-01-05', NULL, 88, 3897, NOW() - INTERVAL 19 DAY), -- 생존
  (9000260, '0190b146-906e-72e5-a17a-000011a25bfa', 'Hearthwild', 'game', '2024-08-18', NULL, 82, 137, NOW() - INTERVAL 26 DAY), -- 생존
  (9000270, '0190b0d0-821d-715b-a960-0000afd9d5ab', 'Ironbark Outpost', 'game', '2018-03-03', NULL, 85, 1485, NOW() - INTERVAL 3 DAY), -- 생존
  (9000280, '0190eddf-51c8-7528-8cd4-00004e114f5c', '얼어붙은 항로', 'game', '2021-10-16', NULL, 83, 2589, NOW() - INTERVAL 10 DAY), -- 생존
  (9000290, '01903472-4748-770f-b98d-0000ec48c90d', '카드 던전: 무한 탑', 'game', '2017-05-01', NULL, 94, 1793, NOW() - INTERVAL 17 DAY), -- 로그라이크
  (9000300, '01904a1b-2100-74f1-ac88-00008a8042be', 'Spellforge Run', 'game', '2019-12-14', NULL, 88, 11435, NOW() - INTERVAL 24 DAY), -- 로그라이크
  (9000310, '01909735-f8cc-763a-90aa-000028b7bc6f', 'Deckbound Wanderer', 'game', '2021-07-27', NULL, 74, 453, NOW() - INTERVAL 1 DAY), -- 로그라이크
  (9000320, '01901b7a-bf4d-7e6d-88bd-0000c6ef3620', '망령의 계단', 'game', '2022-02-12', NULL, 87, 1488, NOW() - INTERVAL 8 DAY), -- 로그라이크
  (9000330, '0190efcc-189a-7d8e-8ba9-00006526afd1', 'Rogue Lantern', 'game', '2017-09-25', NULL, 95, 8600, NOW() - INTERVAL 15 DAY), -- 로그라이크
  (9000340, '019085ad-d7b1-7b53-b225-0000035e2982', 'Gambit Spire', 'game', '2020-04-10', NULL, 85, 3897, NOW() - INTERVAL 22 DAY), -- 로그라이크
  (9000350, '01901f4a-4f6f-7f31-9b91-0000a195a333', 'Hollow Draw', 'game', '2020-11-23', NULL, 79, 2405, NOW() - INTERVAL 29 DAY), -- 로그라이크
  (9000360, '0190c447-8cfc-78d0-a226-00003fcd1ce4', '열두 번째 문', 'game', '2022-06-08', NULL, 79, 2016, NOW() - INTERVAL 6 DAY), -- 로그라이크
  (9000370, '0190fe5f-f6a2-743e-811e-0000de049695', 'Rune Gambit', 'game', '2019-01-21', NULL, 91, 312, NOW() - INTERVAL 13 DAY), -- 로그라이크
  (9000380, '01901d96-4c65-7b39-a757-00007c3c1046', '덱 마스터 아레나', 'game', '2024-08-06', NULL, 82, 1584, NOW() - INTERVAL 20 DAY), -- 로그라이크
  (9000390, '019029e4-c774-7f01-aec4-00001a7389f7', 'Cursed Cartographer', 'game', '2024-03-19', NULL, 93, 590, NOW() - INTERVAL 27 DAY), -- 로그라이크
  (9000400, '0190f59e-cda8-7bc0-a056-0000b8ab03a8', 'Lucky Hex', 'game', '2014-10-04', NULL, 88, 653, NOW() - INTERVAL 4 DAY), -- 로그라이크
  (9000410, '0190bc61-90f3-70f5-b968-000056e27d59', 'Ninefold Crypt', 'game', '2021-05-17', NULL, 98, 640, NOW() - INTERVAL 11 DAY), -- 로그라이크
  (9000420, '0190a6f4-3c6e-7036-835d-0000f519f70a', '잿빛 왕국의 기사', 'game', '2021-12-02', NULL, 94, 3649, NOW() - INTERVAL 18 DAY), -- RPG
  (9000430, '01907987-b1e7-7c9b-ae0a-0000935170bb', 'Moonlit Oath', 'game', '2018-07-15', NULL, 86, 2587, NOW() - INTERVAL 25 DAY), -- RPG
  (9000440, '01905c19-b96d-799b-8961-00003188ea6c', 'The Ninth Ember', 'game', '2024-02-28', NULL, 84, 881, NOW() - INTERVAL 2 DAY), -- RPG
  (9000450, '019072c3-eaff-7635-8058-0000cfc0641d', '은빛 서약', 'game', '2020-09-13', NULL, 86, 734, NOW() - INTERVAL 9 DAY), -- RPG
  (9000460, '0190b1af-c8fe-75fc-a2a2-00006df7ddce', 'Tidebound Saga', 'game', '2024-04-26', NULL, 91, 7856, NOW() - INTERVAL 16 DAY), -- RPG
  (9000470, '0190f4e3-7d77-7047-9310-00000c2f577f', 'Crownless Dawn', 'game', '2023-11-11', NULL, 88, 17959, NOW() - INTERVAL 23 DAY), -- RPG
  (9000480, '01900e2c-2ec5-7c50-8d44-0000aa66d130', '물의 도시 연대기', 'game', '2025-06-24', NULL, 88, 1201, NOW() - INTERVAL 30 DAY), -- RPG
  (9000490, '0190fece-3470-7059-bc7b-0000489e4ae1', 'Starfall Pilgrim', 'game', '2021-01-09', NULL, 80, 5204, NOW() - INTERVAL 7 DAY), -- RPG
  (9000500, '01902fd8-c89e-707b-9db7-0000e6d5c492', 'Thornwall Chronicle', 'game', '2024-08-22', NULL, 88, 15235, NOW() - INTERVAL 14 DAY), -- RPG
  (9000510, '0190a8d4-7423-700d-80d5-0000850d3e43', '검은 별의 용병단', 'game', '2015-03-07', NULL, 87, 2024, NOW() - INTERVAL 21 DAY), -- RPG
  (9000520, '0190d767-a32c-7fdd-91ff-00002344b7f4', '작은 항구 마을', 'game', '2014-10-20', NULL, 84, 1982, NOW() - INTERVAL 28 DAY), -- 경영
  (9000530, '0190e827-e19c-7abc-9f1a-0000c17c31a5', 'Tram City Builder', 'game', '2025-05-05', NULL, 85, 2795, NOW() - INTERVAL 5 DAY), -- 경영
  (9000540, '0190ca1f-64ba-739f-b303-00005fb3ab56', 'Bakery Street', 'game', '2022-12-18', NULL, 74, 2779, NOW() - INTERVAL 12 DAY), -- 경영
  (9000550, '0190a9c9-f5a5-7543-bb93-0000fdeb2507', '구름 농장', 'game', '2023-07-03', NULL, 84, 3106, NOW() - INTERVAL 19 DAY), -- 경영
  (9000560, '0190c936-ecbc-73ec-b765-00009c229eb8', 'Harbor Lights Tycoon', 'game', '2016-02-16', NULL, 76, 134, NOW() - INTERVAL 26 DAY), -- 경영
  (9000570, '01909afd-9c76-73c8-850c-00003a5a1869', 'Greenline Metro', 'game', '2018-09-01', NULL, 91, 9113, NOW() - INTERVAL 3 DAY), -- 경영
  (9000580, '0190c962-3066-72fa-bf97-0000d891921a', 'Mossy Inn', 'game', '2024-04-14', NULL, 79, 4512, NOW() - INTERVAL 10 DAY), -- 경영
  (9000590, '01907a2b-5ec5-7fd2-93e2-000076c90bcb', '산골 온천 경영기', 'game', '2021-11-27', NULL, 90, 1724, NOW() - INTERVAL 17 DAY), -- 경영
  (9000600, '0190c97c-b415-7f5d-9b7d-00001500857c', 'Gearworks Colony', 'game', '2016-06-12', NULL, 81, 2572, NOW() - INTERVAL 24 DAY), -- 경영
  (9000610, '0190d7db-1a1b-78b7-a8da-0000b337ff2d', 'Canal Town Planner', 'game', '2025-01-25', NULL, 77, 3410, NOW() - INTERVAL 1 DAY), -- 경영
  (9000620, '0190a18d-6d06-7599-b40c-0000516f78de', 'Pixel Pilgrim', 'game', '2015-08-10', NULL, 87, 4906, NOW() - INTERVAL 8 DAY), -- 플랫포머
  (9000630, '0190e181-1f11-7ff2-bdbf-0000efa6f28f', '그림자 정원', 'game', '2021-03-23', NULL, 90, 1449, NOW() - INTERVAL 15 DAY), -- 플랫포머
  (9000640, '01902f1b-5139-77e9-812b-00008dde6c40', 'Cinder Climb', 'game', '2019-10-08', NULL, 80, 8858, NOW() - INTERVAL 22 DAY), -- 플랫포머
  (9000650, '01901c54-2628-7446-be7f-00002c15e5f1', 'Moonwell Depths', 'game', '2018-05-21', NULL, 94, 4516, NOW() - INTERVAL 29 DAY), -- 플랫포머
  (9000660, '01907cb6-0167-7b6c-8c20-0000ca4d5fa2', 'Rustbucket Run', 'game', '2022-12-06', NULL, 90, 951, NOW() - INTERVAL 6 DAY), -- 플랫포머
  (9000670, '0190914a-def9-7f68-bc2e-00006884d953', '고양이 탐정 미로', 'game', '2016-07-19', NULL, 80, 14698, NOW() - INTERVAL 13 DAY), -- 플랫포머
  (9000680, '01901dd2-48cd-7d9e-9248-000006bc5304', 'Echo Vault', 'game', '2021-02-04', NULL, 94, 4202, NOW() - INTERVAL 20 DAY), -- 플랫포머
  (9000690, '019030bc-922c-7e7a-b721-0000a4f3ccb5', 'Lumen Spire', 'game', '2025-09-17', NULL, 92, 7894, NOW() - INTERVAL 27 DAY), -- 플랫포머
  (9000700, '0190147d-9718-7494-9b33-0000432b4666', '8비트 기사단', 'game', '2025-04-02', NULL, 85, 598, NOW() - INTERVAL 4 DAY), -- 플랫포머
  (9000710, '0190a683-aaf7-720e-be55-0000e162c017', 'Skyhook Runner', 'game', '2023-11-15', NULL, 75, 1540, NOW() - INTERVAL 11 DAY), -- 플랫포머
  (9000720, '0190515a-dc49-7d6d-b1b1-00007f9a39c8', 'Paper Lanterns', 'game', '2014-06-28', NULL, 88, 947, NOW() - INTERVAL 18 DAY), -- 퍼즐
  (9000730, '0190cfdb-8ba5-79f5-9d53-00001dd1b379', '조각 정원', 'game', '2018-01-13', NULL, 81, 1773, NOW() - INTERVAL 25 DAY), -- 퍼즐
  (9000740, '01908986-8196-785d-8aa4-0000bc092d2a', 'Tilt & Tide', 'game', '2018-08-26', NULL, 93, 3039, NOW() - INTERVAL 2 DAY), -- 퍼즐
  (9000750, '0190c744-f6f6-7f7a-b268-00005a40a6db', 'Quiet Gears', 'game', '2014-03-11', NULL, 93, 3761, NOW() - INTERVAL 9 DAY), -- 퍼즐
  (9000760, '0190ce96-1c95-7ed2-87db-0000f878208c', 'Mosaic Mind', 'game', '2014-10-24', NULL, 86, 15219, NOW() - INTERVAL 16 DAY), -- 퍼즐
  (9000770, '0190a1f9-6ebd-7be9-848a-000096af9a3d', '빛의 퍼즐 상자', 'game', '2020-05-09', NULL, 77, 3406, NOW() - INTERVAL 23 DAY), -- 퍼즐
  (9000780, '0190da01-6462-72c3-b3e9-000034e713ee', 'Vanguard Zero', 'game', '2019-12-22', NULL, 69, 1534, NOW() - INTERVAL 30 DAY), -- 슈팅
  (9000790, '019019de-b031-7a14-9cd1-0000d31e8d9f', 'Arc Strike', 'game', '2015-07-07', NULL, 95, 9215, NOW() - INTERVAL 7 DAY), -- 슈팅
  (9000800, '0190da1f-54f3-7e39-809d-000071560750', 'Neon Breach', 'game', '2019-02-20', NULL, 74, 91, NOW() - INTERVAL 14 DAY), -- 슈팅
  (9000810, '0190a4fd-5148-7d75-a13f-00000f8d8101', '블랙 레인 작전', 'game', '2024-09-05', NULL, 95, 18834, NOW() - INTERVAL 21 DAY), -- 슈팅
  (9000820, '01900fe7-1e36-7803-af43-0000adc4fab2', 'Ricochet League', 'game', '2020-04-18', NULL, 80, 4504, NOW() - INTERVAL 28 DAY), -- 슈팅
  (9000830, '01902dba-0dde-7617-a6f6-00004bfc7463', 'Steel Rally', 'game', '2022-11-03', NULL, 98, 367, NOW() - INTERVAL 5 DAY), -- 슈팅
  (9000840, '0190328c-31da-7e05-8830-0000ea33ee14', 'The Quiet Ward', 'game', '2019-06-16', NULL, 88, 2145, NOW() - INTERVAL 12 DAY), -- 공포
  (9000850, '0190ce27-a7a5-78a6-8ea7-0000886b67c5', '검은 숲 산장', 'game', '2022-01-01', NULL, 87, 633, NOW() - INTERVAL 19 DAY), -- 공포
  (9000860, '01908cd9-9f00-70e5-afe7-000026a2e176', 'Hollowmere', 'game', '2023-08-14', NULL, 82, 21613, NOW() - INTERVAL 26 DAY), -- 공포
  (9000870, '01900a61-64b4-7abd-9908-0000c4da5b27', 'Static Hours', 'game', '2020-03-27', NULL, 87, 13376, NOW() - INTERVAL 3 DAY), -- 공포
  (9000880, '01903515-56ac-7489-a19e-00006311d4d8', '지하 7층', 'game', '2025-10-12', NULL, 91, 2325, NOW() - INTERVAL 10 DAY), -- 공포
  (9001010, '0190f0a1-7c2e-7a41-8d3b-00000000a001', 'Pocket Galaxy', NULL, NULL, NULL, NULL, NULL, NULL), -- 게임 정보 채우기 전
  (9001020, '0190f0a1-7c2e-7a41-8d3b-00000000a002', '작은 등대지기', NULL, NULL, NULL, NULL, NULL, NULL), -- 게임 정보 채우기 전
  (9001030, NULL, 'Copper Bell', NULL, NULL, NULL, NULL, NULL, NULL); -- 게임 정보 채우기 전

INSERT INTO game_company (steam_app_id, company_id, role) VALUES
  (9000010, 1, 'DEVELOPER'), -- Iron Crown: Dominion
  (9000010, 1, 'PUBLISHER'), -- 같은 회사가 배급
  (9000020, 2, 'DEVELOPER'), -- 별빛 개척지
  (9000020, 2, 'PUBLISHER'), -- 같은 회사가 배급
  (9000030, 3, 'DEVELOPER'), -- Hexfall Empires
  (9000030, 4, 'PUBLISHER'),
  (9000040, 1, 'DEVELOPER'), -- 강철 평원 1914
  (9000040, 5, 'PUBLISHER'),
  (9000050, 2, 'DEVELOPER'), -- Deepcore Colony
  (9000050, 6, 'PUBLISHER'),
  (9000060, 3, 'DEVELOPER'), -- 제국의 항로
  (9000060, 3, 'PUBLISHER'), -- 같은 회사가 배급
  (9000070, 1, 'DEVELOPER'), -- Ember Kingdoms
  (9000070, 4, 'PUBLISHER'),
  (9000080, 2, 'DEVELOPER'), -- Saltmarsh Settlers
  (9000080, 7, 'PUBLISHER'),
  (9000090, 3, 'DEVELOPER'), -- Northwatch Tactics
  (9000090, 6, 'PUBLISHER'),
  (9000100, 1, 'DEVELOPER'), -- 레드 메사 개척기
  (9000100, 5, 'PUBLISHER'),
  (9000110, 2, 'DEVELOPER'), -- Frostline Dominion
  (9000110, 2, 'PUBLISHER'), -- 같은 회사가 배급
  (9000120, 3, 'DEVELOPER'), -- 왕좌의 지도
  (9000120, 6, 'PUBLISHER'),
  (9000130, 1, 'DEVELOPER'), -- Brass & Steam Republic
  (9000130, 4, 'PUBLISHER'),
  (9000140, 2, 'DEVELOPER'), -- Tidecaller Empires
  (9000140, 5, 'PUBLISHER'),
  (9000150, 3, 'DEVELOPER'), -- 황무지 정착민
  (9000150, 4, 'PUBLISHER'),
  (9000160, 1, 'DEVELOPER'), -- Starward Colonies
  (9000160, 1, 'PUBLISHER'), -- 같은 회사가 배급
  (9000170, 8, 'DEVELOPER'), -- 콜드 하버 생존기
  (9000170, 8, 'PUBLISHER'), -- 같은 회사가 배급
  (9000180, 9, 'DEVELOPER'), -- Driftwood Isles
  (9000180, 7, 'PUBLISHER'),
  (9000190, 8, 'DEVELOPER'), -- Ashen Frontier
  (9000190, 8, 'PUBLISHER'), -- 같은 회사가 배급
  (9000200, 9, 'DEVELOPER'), -- 얼음 아래 마을
  (9000200, 7, 'PUBLISHER'),
  (9000210, 8, 'DEVELOPER'), -- Verdant Ruins
  (9000210, 8, 'PUBLISHER'), -- 같은 회사가 배급
  (9000220, 9, 'DEVELOPER'), -- Lantern Woods
  (9000220, 9, 'PUBLISHER'), -- 같은 회사가 배급
  (9000230, 8, 'DEVELOPER'), -- 붉은 사막의 밤
  (9000230, 4, 'PUBLISHER'),
  (9000240, 9, 'DEVELOPER'), -- Wildbloom Camp
  (9000240, 9, 'PUBLISHER'), -- 같은 회사가 배급
  (9000250, 8, 'DEVELOPER'), -- Stormcairn
  (9000250, 8, 'PUBLISHER'), -- 같은 회사가 배급
  (9000260, 9, 'DEVELOPER'), -- Hearthwild
  (9000260, 5, 'PUBLISHER'),
  (9000270, 8, 'DEVELOPER'), -- Ironbark Outpost
  (9000270, 6, 'PUBLISHER'),
  (9000280, 9, 'DEVELOPER'), -- 얼어붙은 항로
  (9000280, 9, 'PUBLISHER'), -- 같은 회사가 배급
  (9000290, 10, 'DEVELOPER'), -- 카드 던전: 무한 탑
  (9000290, 10, 'PUBLISHER'), -- 같은 회사가 배급
  (9000300, 11, 'DEVELOPER'), -- Spellforge Run
  (9000300, 7, 'PUBLISHER'),
  (9000310, 10, 'DEVELOPER'), -- Deckbound Wanderer
  (9000310, 10, 'PUBLISHER'), -- 같은 회사가 배급
  (9000320, 11, 'DEVELOPER'), -- 망령의 계단
  (9000320, 11, 'PUBLISHER'), -- 같은 회사가 배급
  (9000330, 10, 'DEVELOPER'), -- Rogue Lantern
  (9000330, 4, 'PUBLISHER'),
  (9000340, 11, 'DEVELOPER'), -- Gambit Spire
  (9000340, 11, 'PUBLISHER'), -- 같은 회사가 배급
  (9000350, 10, 'DEVELOPER'), -- Hollow Draw
  (9000350, 10, 'PUBLISHER'), -- 같은 회사가 배급
  (9000360, 11, 'DEVELOPER'), -- 열두 번째 문
  (9000360, 7, 'PUBLISHER'),
  (9000370, 10, 'DEVELOPER'), -- Rune Gambit
  (9000370, 6, 'PUBLISHER'),
  (9000380, 11, 'DEVELOPER'), -- 덱 마스터 아레나
  (9000380, 5, 'PUBLISHER'),
  (9000390, 10, 'DEVELOPER'), -- Cursed Cartographer
  (9000390, 5, 'PUBLISHER'),
  (9000400, 11, 'DEVELOPER'), -- Lucky Hex
  (9000400, 6, 'PUBLISHER'),
  (9000410, 10, 'DEVELOPER'), -- Ninefold Crypt
  (9000410, 4, 'PUBLISHER'),
  (9000420, 12, 'DEVELOPER'), -- 잿빛 왕국의 기사
  (9000420, 12, 'PUBLISHER'), -- 같은 회사가 배급
  (9000430, 13, 'DEVELOPER'), -- Moonlit Oath
  (9000430, 6, 'PUBLISHER'),
  (9000440, 12, 'DEVELOPER'), -- The Ninth Ember
  (9000440, 12, 'PUBLISHER'), -- 같은 회사가 배급
  (9000450, 13, 'DEVELOPER'), -- 은빛 서약
  (9000450, 4, 'PUBLISHER'),
  (9000460, 12, 'DEVELOPER'), -- Tidebound Saga
  (9000460, 6, 'PUBLISHER'),
  (9000470, 13, 'DEVELOPER'), -- Crownless Dawn
  (9000470, 7, 'PUBLISHER'),
  (9000480, 12, 'DEVELOPER'), -- 물의 도시 연대기
  (9000480, 5, 'PUBLISHER'),
  (9000490, 13, 'DEVELOPER'), -- Starfall Pilgrim
  (9000490, 6, 'PUBLISHER'),
  (9000500, 12, 'DEVELOPER'), -- Thornwall Chronicle
  (9000500, 7, 'PUBLISHER'),
  (9000510, 13, 'DEVELOPER'), -- 검은 별의 용병단
  (9000510, 6, 'PUBLISHER'),
  (9000520, 14, 'DEVELOPER'), -- 작은 항구 마을
  (9000520, 14, 'PUBLISHER'), -- 같은 회사가 배급
  (9000530, 15, 'DEVELOPER'), -- Tram City Builder
  (9000530, 4, 'PUBLISHER'),
  (9000540, 14, 'DEVELOPER'), -- Bakery Street
  (9000540, 7, 'PUBLISHER'),
  (9000550, 15, 'DEVELOPER'), -- 구름 농장
  (9000550, 7, 'PUBLISHER'),
  (9000560, 14, 'DEVELOPER'), -- Harbor Lights Tycoon
  (9000560, 14, 'PUBLISHER'), -- 같은 회사가 배급
  (9000570, 15, 'DEVELOPER'), -- Greenline Metro
  (9000570, 15, 'PUBLISHER'), -- 같은 회사가 배급
  (9000580, 14, 'DEVELOPER'), -- Mossy Inn
  (9000580, 14, 'PUBLISHER'), -- 같은 회사가 배급
  (9000590, 15, 'DEVELOPER'), -- 산골 온천 경영기
  (9000590, 15, 'PUBLISHER'), -- 같은 회사가 배급
  (9000600, 14, 'DEVELOPER'), -- Gearworks Colony
  (9000600, 14, 'PUBLISHER'), -- 같은 회사가 배급
  (9000610, 15, 'DEVELOPER'), -- Canal Town Planner
  (9000610, 5, 'PUBLISHER'),
  (9000620, 16, 'DEVELOPER'), -- Pixel Pilgrim
  (9000620, 16, 'PUBLISHER'), -- 같은 회사가 배급
  (9000630, 17, 'DEVELOPER'), -- 그림자 정원
  (9000630, 7, 'PUBLISHER'),
  (9000640, 16, 'DEVELOPER'), -- Cinder Climb
  (9000640, 16, 'PUBLISHER'), -- 같은 회사가 배급
  (9000650, 17, 'DEVELOPER'), -- Moonwell Depths
  (9000650, 4, 'PUBLISHER'),
  (9000660, 16, 'DEVELOPER'), -- Rustbucket Run
  (9000660, 16, 'PUBLISHER'), -- 같은 회사가 배급
  (9000670, 17, 'DEVELOPER'), -- 고양이 탐정 미로
  (9000670, 5, 'PUBLISHER'),
  (9000680, 16, 'DEVELOPER'), -- Echo Vault
  (9000680, 16, 'PUBLISHER'), -- 같은 회사가 배급
  (9000690, 17, 'DEVELOPER'), -- Lumen Spire
  (9000690, 17, 'PUBLISHER'), -- 같은 회사가 배급
  (9000700, 16, 'DEVELOPER'), -- 8비트 기사단
  (9000700, 16, 'PUBLISHER'), -- 같은 회사가 배급
  (9000710, 17, 'DEVELOPER'), -- Skyhook Runner
  (9000710, 17, 'PUBLISHER'), -- 같은 회사가 배급
  (9000720, 18, 'DEVELOPER'), -- Paper Lanterns
  (9000720, 18, 'PUBLISHER'), -- 같은 회사가 배급
  (9000730, 18, 'DEVELOPER'), -- 조각 정원
  (9000730, 18, 'PUBLISHER'), -- 같은 회사가 배급
  (9000740, 18, 'DEVELOPER'), -- Tilt & Tide
  (9000740, 18, 'PUBLISHER'), -- 같은 회사가 배급
  (9000750, 18, 'DEVELOPER'), -- Quiet Gears
  (9000750, 5, 'PUBLISHER'),
  (9000760, 18, 'DEVELOPER'), -- Mosaic Mind
  (9000760, 18, 'PUBLISHER'), -- 같은 회사가 배급
  (9000770, 18, 'DEVELOPER'), -- 빛의 퍼즐 상자
  (9000770, 18, 'PUBLISHER'), -- 같은 회사가 배급
  (9000780, 19, 'DEVELOPER'), -- Vanguard Zero
  (9000780, 19, 'PUBLISHER'), -- 같은 회사가 배급
  (9000790, 19, 'DEVELOPER'), -- Arc Strike
  (9000790, 19, 'PUBLISHER'), -- 같은 회사가 배급
  (9000800, 19, 'DEVELOPER'), -- Neon Breach
  (9000800, 4, 'PUBLISHER'),
  (9000810, 19, 'DEVELOPER'), -- 블랙 레인 작전
  (9000810, 6, 'PUBLISHER'),
  (9000820, 19, 'DEVELOPER'), -- Ricochet League
  (9000820, 7, 'PUBLISHER'),
  (9000830, 19, 'DEVELOPER'), -- Steel Rally
  (9000830, 19, 'PUBLISHER'), -- 같은 회사가 배급
  (9000840, 20, 'DEVELOPER'), -- The Quiet Ward
  (9000840, 20, 'PUBLISHER'), -- 같은 회사가 배급
  (9000850, 20, 'DEVELOPER'), -- 검은 숲 산장
  (9000850, 20, 'PUBLISHER'), -- 같은 회사가 배급
  (9000860, 20, 'DEVELOPER'), -- Hollowmere
  (9000860, 20, 'PUBLISHER'), -- 같은 회사가 배급
  (9000870, 20, 'DEVELOPER'), -- Static Hours
  (9000870, 7, 'PUBLISHER'),
  (9000880, 20, 'DEVELOPER'), -- 지하 7층
  (9000880, 20, 'PUBLISHER'); -- 같은 회사가 배급

INSERT INTO game_tag (steam_app_id, tag_id) VALUES
  (9000010, 1), (9000010, 2), (9000010, 3), (9000010, 4), (9000010, 5), (9000010, 6), -- Iron Crown: Dominion: Strategy, 4X, Base Building, Resource Management, Turn-Based, Singleplayer
  (9000020, 1), (9000020, 3), (9000020, 4), (9000020, 7), (9000020, 8), -- 별빛 개척지: Strategy, Base Building, Resource Management, Simulation, Indie
  (9000030, 1), (9000030, 2), (9000030, 5), (9000030, 9), (9000030, 6), -- Hexfall Empires: Strategy, 4X, Turn-Based, Grand Strategy, Singleplayer
  (9000040, 1), (9000040, 9), (9000040, 5), (9000040, 6), -- 강철 평원 1914: Strategy, Grand Strategy, Turn-Based, Singleplayer
  (9000050, 1), (9000050, 3), (9000050, 4), (9000050, 10), (9000050, 8), -- Deepcore Colony: Strategy, Base Building, Resource Management, Survival, Indie
  (9000060, 1), (9000060, 2), (9000060, 4), (9000060, 6), -- 제국의 항로: Strategy, 4X, Resource Management, Singleplayer
  (9000070, 1), (9000070, 3), (9000070, 4), (9000070, 2), (9000070, 5), (9000070, 6), -- Ember Kingdoms: Strategy, Base Building, Resource Management, 4X, Turn-Based, Singleplayer
  (9000080, 1), (9000080, 4), (9000080, 9), (9000080, 5), (9000080, 2), (9000080, 11), (9000080, 7), (9000080, 6), (9000080, 8), -- Saltmarsh Settlers: Strategy, Resource Management, Grand Strategy, Turn-Based, 4X, City Builder, Simulation, Singleplayer, Indie
  (9000090, 1), (9000090, 2), (9000090, 3), (9000090, 9), (9000090, 4), (9000090, 12), (9000090, 13), (9000090, 8), -- Northwatch Tactics: Strategy, 4X, Base Building, Grand Strategy, Resource Management, Turn-Based Tactics, Fantasy, Indie
  (9000100, 1), (9000100, 3), (9000100, 9), (9000100, 5), (9000100, 6), (9000100, 8), -- 레드 메사 개척기: Strategy, Base Building, Grand Strategy, Turn-Based, Singleplayer, Indie
  (9000110, 1), (9000110, 2), (9000110, 4), (9000110, 5), (9000110, 10), (9000110, 3), (9000110, 6), -- Frostline Dominion: Strategy, 4X, Resource Management, Turn-Based, Survival, Base Building, Singleplayer
  (9000120, 1), (9000120, 5), (9000120, 4), (9000120, 2), (9000120, 8), -- 왕좌의 지도: Strategy, Turn-Based, Resource Management, 4X, Indie
  (9000130, 1), (9000130, 9), (9000130, 4), (9000130, 5), (9000130, 11), (9000130, 12), (9000130, 6), (9000130, 8), -- Brass & Steam Republic: Strategy, Grand Strategy, Resource Management, Turn-Based, City Builder, Turn-Based Tactics, Singleplayer, Indie
  (9000140, 1), (9000140, 2), (9000140, 3), (9000140, 5), (9000140, 11), (9000140, 7), (9000140, 6), (9000140, 8), -- Tidecaller Empires: Strategy, 4X, Base Building, Turn-Based, City Builder, Simulation, Singleplayer, Indie
  (9000150, 1), (9000150, 9), (9000150, 3), (9000150, 2), (9000150, 8), (9000150, 14), -- 황무지 정착민: Strategy, Grand Strategy, Base Building, 4X, Indie, Action
  (9000160, 1), (9000160, 9), (9000160, 2), (9000160, 3), (9000160, 5), (9000160, 8), (9000160, 15), -- Starward Colonies: Strategy, Grand Strategy, 4X, Base Building, Turn-Based, Indie, Casual
  (9000170, 10), (9000170, 16), (9000170, 17), (9000170, 18), (9000170, 6), -- 콜드 하버 생존기: Survival, Co-op, Crafting, Open World, Singleplayer
  (9000180, 10), (9000180, 16), (9000180, 19), (9000180, 8), -- Driftwood Isles: Survival, Co-op, Exploration, Indie
  (9000190, 10), (9000190, 16), (9000190, 17), (9000190, 3), (9000190, 20), -- Ashen Frontier: Survival, Co-op, Crafting, Base Building, Multiplayer
  (9000200, 10), (9000200, 16), (9000200, 19), (9000200, 18), (9000200, 17), (9000200, 3), (9000200, 4), (9000200, 6), (9000200, 8), (9000200, 14), -- 얼음 아래 마을: Survival, Co-op, Exploration, Open World, Crafting, Base Building, Resource Management, Singleplayer, Indie, Action
  (9000210, 10), (9000210, 18), (9000210, 19), (9000210, 16), (9000210, 20), (9000210, 21), (9000210, 15), -- Verdant Ruins: Survival, Open World, Exploration, Co-op, Multiplayer, Adventure, Casual
  (9000220, 10), (9000220, 16), (9000220, 19), (9000220, 3), (9000220, 8), -- Lantern Woods: Survival, Co-op, Exploration, Base Building, Indie
  (9000230, 10), (9000230, 18), (9000230, 17), (9000230, 19), (9000230, 16), (9000230, 4), (9000230, 20), (9000230, 22), (9000230, 6), (9000230, 8), (9000230, 14), -- 붉은 사막의 밤: Survival, Open World, Crafting, Exploration, Co-op, Resource Management, Multiplayer, Sandbox, Singleplayer, Indie, Action
  (9000240, 10), (9000240, 19), (9000240, 18), (9000240, 16), (9000240, 17), (9000240, 3), -- Wildbloom Camp: Survival, Exploration, Open World, Co-op, Crafting, Base Building
  (9000250, 10), (9000250, 16), (9000250, 17), (9000250, 18), (9000250, 19), -- Stormcairn: Survival, Co-op, Crafting, Open World, Exploration
  (9000260, 10), (9000260, 19), (9000260, 16), (9000260, 17), (9000260, 18), (9000260, 3), -- Hearthwild: Survival, Exploration, Co-op, Crafting, Open World, Base Building
  (9000270, 10), (9000270, 16), (9000270, 17), (9000270, 18), (9000270, 19), (9000270, 3), (9000270, 4), (9000270, 6), (9000270, 21), -- Ironbark Outpost: Survival, Co-op, Crafting, Open World, Exploration, Base Building, Resource Management, Singleplayer, Adventure
  (9000280, 10), (9000280, 16), (9000280, 19), (9000280, 17), (9000280, 3), (9000280, 4), (9000280, 6), (9000280, 8), -- 얼어붙은 항로: Survival, Co-op, Exploration, Crafting, Base Building, Resource Management, Singleplayer, Indie
  (9000290, 23), (9000290, 24), (9000290, 25), (9000290, 26), (9000290, 12), (9000290, 6), (9000290, 8), -- 카드 던전: 무한 탑: Roguelike, Deckbuilding, Card Game, Replay Value, Turn-Based Tactics, Singleplayer, Indie
  (9000300, 23), (9000300, 24), (9000300, 25), (9000300, 13), (9000300, 26), -- Spellforge Run: Roguelike, Deckbuilding, Card Game, Fantasy, Replay Value
  (9000310, 23), (9000310, 24), (9000310, 12), (9000310, 27), (9000310, 8), -- Deckbound Wanderer: Roguelike, Deckbuilding, Turn-Based Tactics, Pixel Graphics, Indie
  (9000320, 23), (9000320, 26), (9000320, 28), (9000320, 27), (9000320, 14), -- 망령의 계단: Roguelike, Replay Value, Difficult, Pixel Graphics, Action
  (9000330, 23), (9000330, 24), (9000330, 26), (9000330, 25), (9000330, 12), (9000330, 1), (9000330, 6), (9000330, 14), -- Rogue Lantern: Roguelike, Deckbuilding, Replay Value, Card Game, Turn-Based Tactics, Strategy, Singleplayer, Action
  (9000340, 23), (9000340, 24), (9000340, 12), (9000340, 26), (9000340, 13), (9000340, 8), -- Gambit Spire: Roguelike, Deckbuilding, Turn-Based Tactics, Replay Value, Fantasy, Indie
  (9000350, 23), (9000350, 24), (9000350, 26), (9000350, 12), (9000350, 5), (9000350, 27), (9000350, 1), (9000350, 6), -- Hollow Draw: Roguelike, Deckbuilding, Replay Value, Turn-Based Tactics, Turn-Based, Pixel Graphics, Strategy, Singleplayer
  (9000360, 23), (9000360, 25), (9000360, 12), (9000360, 26), (9000360, 24), (9000360, 27), (9000360, 1), (9000360, 6), (9000360, 8), -- 열두 번째 문: Roguelike, Card Game, Turn-Based Tactics, Replay Value, Deckbuilding, Pixel Graphics, Strategy, Singleplayer, Indie
  (9000370, 23), (9000370, 12), (9000370, 26), (9000370, 25), (9000370, 8), (9000370, 14), -- Rune Gambit: Roguelike, Turn-Based Tactics, Replay Value, Card Game, Indie, Action
  (9000380, 23), (9000380, 12), (9000380, 24), (9000380, 25), (9000380, 6), (9000380, 21), -- 덱 마스터 아레나: Roguelike, Turn-Based Tactics, Deckbuilding, Card Game, Singleplayer, Adventure
  (9000390, 23), (9000390, 26), (9000390, 25), (9000390, 24), (9000390, 6), (9000390, 8), -- Cursed Cartographer: Roguelike, Replay Value, Card Game, Deckbuilding, Singleplayer, Indie
  (9000400, 23), (9000400, 25), (9000400, 26), (9000400, 24), (9000400, 27), (9000400, 28), (9000400, 6), (9000400, 8), (9000400, 14), (9000400, 15), -- Lucky Hex: Roguelike, Card Game, Replay Value, Deckbuilding, Pixel Graphics, Difficult, Singleplayer, Indie, Action, Casual
  (9000410, 23), (9000410, 24), (9000410, 12), (9000410, 25), (9000410, 6), -- Ninefold Crypt: Roguelike, Deckbuilding, Turn-Based Tactics, Card Game, Singleplayer
  (9000420, 29), (9000420, 30), (9000420, 31), (9000420, 32), (9000420, 6), (9000420, 8), -- 잿빛 왕국의 기사: RPG, Choices Matter, Party-Based RPG, Story Rich, Singleplayer, Indie
  (9000430, 29), (9000430, 13), (9000430, 32), (9000430, 30), (9000430, 12), -- Moonlit Oath: RPG, Fantasy, Story Rich, Choices Matter, Turn-Based Tactics
  (9000440, 29), (9000440, 13), (9000440, 31), (9000440, 32), (9000440, 12), (9000440, 18), (9000440, 6), (9000440, 8), -- The Ninth Ember: RPG, Fantasy, Party-Based RPG, Story Rich, Turn-Based Tactics, Open World, Singleplayer, Indie
  (9000450, 29), (9000450, 13), (9000450, 31), (9000450, 32), (9000450, 30), (9000450, 6), (9000450, 8), -- 은빛 서약: RPG, Fantasy, Party-Based RPG, Story Rich, Choices Matter, Singleplayer, Indie
  (9000460, 29), (9000460, 30), (9000460, 13), (9000460, 31), (9000460, 32), (9000460, 5), (9000460, 26), -- Tidebound Saga: RPG, Choices Matter, Fantasy, Party-Based RPG, Story Rich, Turn-Based, Replay Value
  (9000470, 29), (9000470, 32), (9000470, 30), (9000470, 31), (9000470, 13), (9000470, 26), (9000470, 6), (9000470, 14), -- Crownless Dawn: RPG, Story Rich, Choices Matter, Party-Based RPG, Fantasy, Replay Value, Singleplayer, Action
  (9000480, 29), (9000480, 32), (9000480, 30), (9000480, 13), (9000480, 8), -- 물의 도시 연대기: RPG, Story Rich, Choices Matter, Fantasy, Indie
  (9000490, 29), (9000490, 31), (9000490, 30), (9000490, 13), (9000490, 32), (9000490, 12), (9000490, 5), (9000490, 18), (9000490, 6), (9000490, 21), -- Starfall Pilgrim: RPG, Party-Based RPG, Choices Matter, Fantasy, Story Rich, Turn-Based Tactics, Turn-Based, Open World, Singleplayer, Adventure
  (9000500, 29), (9000500, 30), (9000500, 13), (9000500, 32), (9000500, 8), (9000500, 15), -- Thornwall Chronicle: RPG, Choices Matter, Fantasy, Story Rich, Indie, Casual
  (9000510, 29), (9000510, 13), (9000510, 32), (9000510, 30), (9000510, 12), (9000510, 18), (9000510, 8), (9000510, 14), -- 검은 별의 용병단: RPG, Fantasy, Story Rich, Choices Matter, Turn-Based Tactics, Open World, Indie, Action
  (9000520, 33), (9000520, 7), (9000520, 11), (9000520, 34), (9000520, 22), (9000520, 4), (9000520, 35), (9000520, 36), (9000520, 6), (9000520, 15), -- 작은 항구 마을: Management, Simulation, City Builder, Cozy, Sandbox, Resource Management, Cute, Relaxing, Singleplayer, Casual
  (9000530, 33), (9000530, 7), (9000530, 11), (9000530, 22), (9000530, 34), (9000530, 3), (9000530, 6), (9000530, 8), -- Tram City Builder: Management, Simulation, City Builder, Sandbox, Cozy, Base Building, Singleplayer, Indie
  (9000540, 33), (9000540, 11), (9000540, 34), (9000540, 22), (9000540, 35), (9000540, 14), -- Bakery Street: Management, City Builder, Cozy, Sandbox, Cute, Action
  (9000550, 33), (9000550, 34), (9000550, 7), (9000550, 11), (9000550, 3), (9000550, 35), (9000550, 36), (9000550, 6), (9000550, 8), -- 구름 농장: Management, Cozy, Simulation, City Builder, Base Building, Cute, Relaxing, Singleplayer, Indie
  (9000560, 33), (9000560, 22), (9000560, 11), (9000560, 7), (9000560, 4), (9000560, 6), (9000560, 8), -- Harbor Lights Tycoon: Management, Sandbox, City Builder, Simulation, Resource Management, Singleplayer, Indie
  (9000570, 33), (9000570, 22), (9000570, 7), (9000570, 11), (9000570, 34), (9000570, 3), (9000570, 8), (9000570, 15), -- Greenline Metro: Management, Sandbox, Simulation, City Builder, Cozy, Base Building, Indie, Casual
  (9000580, 33), (9000580, 7), (9000580, 11), (9000580, 34), (9000580, 22), (9000580, 4), (9000580, 35), (9000580, 36), (9000580, 6), -- Mossy Inn: Management, Simulation, City Builder, Cozy, Sandbox, Resource Management, Cute, Relaxing, Singleplayer
  (9000590, 33), (9000590, 34), (9000590, 11), (9000590, 22), (9000590, 7), (9000590, 4), (9000590, 3), (9000590, 36), (9000590, 6), (9000590, 14), (9000590, 21), -- 산골 온천 경영기: Management, Cozy, City Builder, Sandbox, Simulation, Resource Management, Base Building, Relaxing, Singleplayer, Action, Adventure
  (9000600, 33), (9000600, 34), (9000600, 22), (9000600, 7), (9000600, 11), (9000600, 4), (9000600, 35), (9000600, 36), (9000600, 6), (9000600, 8), -- Gearworks Colony: Management, Cozy, Sandbox, Simulation, City Builder, Resource Management, Cute, Relaxing, Singleplayer, Indie
  (9000610, 33), (9000610, 22), (9000610, 11), (9000610, 34), (9000610, 3), (9000610, 1), (9000610, 36), -- Canal Town Planner: Management, Sandbox, City Builder, Cozy, Base Building, Strategy, Relaxing
  (9000620, 37), (9000620, 27), (9000620, 28), (9000620, 38), (9000620, 8), -- Pixel Pilgrim: Platformer, Pixel Graphics, Difficult, 2D, Indie
  (9000630, 37), (9000630, 39), (9000630, 27), (9000630, 40), (9000630, 38), -- 그림자 정원: Platformer, Metroidvania, Pixel Graphics, Dark, 2D
  (9000640, 37), (9000640, 28), (9000640, 38), (9000640, 26), (9000640, 8), -- Cinder Climb: Platformer, Difficult, 2D, Replay Value, Indie
  (9000650, 37), (9000650, 38), (9000650, 28), (9000650, 39), (9000650, 19), (9000650, 35), (9000650, 21), -- Moonwell Depths: Platformer, 2D, Difficult, Metroidvania, Exploration, Cute, Adventure
  (9000660, 37), (9000660, 39), (9000660, 28), (9000660, 38), (9000660, 27), (9000660, 23), (9000660, 35), (9000660, 14), -- Rustbucket Run: Platformer, Metroidvania, Difficult, 2D, Pixel Graphics, Roguelike, Cute, Action
  (9000670, 37), (9000670, 28), (9000670, 39), (9000670, 38), (9000670, 27), (9000670, 26), (9000670, 8), -- 고양이 탐정 미로: Platformer, Difficult, Metroidvania, 2D, Pixel Graphics, Replay Value, Indie
  (9000680, 37), (9000680, 38), (9000680, 39), (9000680, 27), (9000680, 28), (9000680, 23), (9000680, 6), (9000680, 14), -- Echo Vault: Platformer, 2D, Metroidvania, Pixel Graphics, Difficult, Roguelike, Singleplayer, Action
  (9000690, 37), (9000690, 39), (9000690, 38), (9000690, 27), (9000690, 6), (9000690, 8), (9000690, 15), -- Lumen Spire: Platformer, Metroidvania, 2D, Pixel Graphics, Singleplayer, Indie, Casual
  (9000700, 37), (9000700, 39), (9000700, 38), (9000700, 28), (9000700, 27), (9000700, 23), (9000700, 19), (9000700, 6), (9000700, 21), (9000700, 15), -- 8비트 기사단: Platformer, Metroidvania, 2D, Difficult, Pixel Graphics, Roguelike, Exploration, Singleplayer, Adventure, Casual
  (9000710, 37), (9000710, 39), (9000710, 38), (9000710, 28), (9000710, 21), -- Skyhook Runner: Platformer, Metroidvania, 2D, Difficult, Adventure
  (9000720, 41), (9000720, 35), (9000720, 42), (9000720, 38), (9000720, 6), (9000720, 8), -- Paper Lanterns: Puzzle, Cute, Short, 2D, Singleplayer, Indie
  (9000730, 41), (9000730, 35), (9000730, 42), (9000730, 36), (9000730, 38), -- 조각 정원: Puzzle, Cute, Short, Relaxing, 2D
  (9000740, 41), (9000740, 42), (9000740, 35), (9000740, 36), (9000740, 6), (9000740, 8), (9000740, 15), -- Tilt & Tide: Puzzle, Short, Cute, Relaxing, Singleplayer, Indie, Casual
  (9000750, 41), (9000750, 38), (9000750, 36), (9000750, 35), (9000750, 42), (9000750, 27), (9000750, 32), (9000750, 8), -- Quiet Gears: Puzzle, 2D, Relaxing, Cute, Short, Pixel Graphics, Story Rich, Indie
  (9000760, 41), (9000760, 36), (9000760, 38), (9000760, 35), (9000760, 42), (9000760, 6), -- Mosaic Mind: Puzzle, Relaxing, 2D, Cute, Short, Singleplayer
  (9000770, 41), (9000770, 36), (9000770, 38), (9000770, 35), (9000770, 6), (9000770, 8), -- 빛의 퍼즐 상자: Puzzle, Relaxing, 2D, Cute, Singleplayer, Indie
  (9000780, 43), (9000780, 44), (9000780, 45), (9000780, 20), (9000780, 46), (9000780, 16), (9000780, 14), (9000780, 21), -- Vanguard Zero: FPS, Competitive, PvP, Multiplayer, Shooter, Co-op, Action, Adventure
  (9000790, 43), (9000790, 46), (9000790, 44), (9000790, 45), (9000790, 20), (9000790, 16), (9000790, 10), (9000790, 23), (9000790, 6), (9000790, 14), -- Arc Strike: FPS, Shooter, Competitive, PvP, Multiplayer, Co-op, Survival, Roguelike, Singleplayer, Action
  (9000800, 43), (9000800, 45), (9000800, 46), (9000800, 44), (9000800, 6), (9000800, 15), -- Neon Breach: FPS, PvP, Shooter, Competitive, Singleplayer, Casual
  (9000810, 43), (9000810, 20), (9000810, 44), (9000810, 45), (9000810, 16), (9000810, 6), (9000810, 14), (9000810, 15), -- 블랙 레인 작전: FPS, Multiplayer, Competitive, PvP, Co-op, Singleplayer, Action, Casual
  (9000820, 43), (9000820, 45), (9000820, 20), (9000820, 44), (9000820, 6), (9000820, 8), -- Ricochet League: FPS, PvP, Multiplayer, Competitive, Singleplayer, Indie
  (9000830, 43), (9000830, 46), (9000830, 20), (9000830, 45), (9000830, 16), (9000830, 10), (9000830, 6), -- Steel Rally: FPS, Shooter, Multiplayer, PvP, Co-op, Survival, Singleplayer
  (9000840, 47), (9000840, 48), (9000840, 49), (9000840, 50), (9000840, 40), (9000840, 19), (9000840, 32), (9000840, 16), (9000840, 6), (9000840, 8), (9000840, 15), -- The Quiet Ward: Horror, First-Person, Atmospheric, Psychological Horror, Dark, Exploration, Story Rich, Co-op, Singleplayer, Indie, Casual
  (9000850, 47), (9000850, 50), (9000850, 40), (9000850, 48), (9000850, 10), (9000850, 19), (9000850, 16), (9000850, 6), (9000850, 8), (9000850, 15), -- 검은 숲 산장: Horror, Psychological Horror, Dark, First-Person, Survival, Exploration, Co-op, Singleplayer, Indie, Casual
  (9000860, 47), (9000860, 49), (9000860, 48), (9000860, 40), (9000860, 50), (9000860, 6), -- Hollowmere: Horror, Atmospheric, First-Person, Dark, Psychological Horror, Singleplayer
  (9000870, 47), (9000870, 48), (9000870, 50), (9000870, 49), (9000870, 40), (9000870, 10), (9000870, 19), (9000870, 32), (9000870, 6), (9000870, 8), (9000870, 21), -- Static Hours: Horror, First-Person, Psychological Horror, Atmospheric, Dark, Survival, Exploration, Story Rich, Singleplayer, Indie, Adventure
  (9000880, 47), (9000880, 50), (9000880, 48), (9000880, 40), (9000880, 49), (9000880, 6), (9000880, 8), (9000880, 21); -- 지하 7층: Horror, Psychological Horror, First-Person, Dark, Atmospheric, Singleplayer, Indie, Adventure

INSERT INTO owned_game (user_id, steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at) VALUES
  (1, 9000010, 8880, 0, NOW() - INTERVAL 26 DAY), -- 1 전략 마니아 · Iron Crown: Dominion
  (1, 9000030, 5760, 0, NOW() - INTERVAL 63 DAY), -- 1 전략 마니아 · Hexfall Empires
  (1, 9000020, 3660, 0, NOW() - INTERVAL 100 DAY), -- 1 전략 마니아 · 별빛 개척지
  (1, 9000050, 2460, 0, NOW() - INTERVAL 137 DAY), -- 1 전략 마니아 · Deepcore Colony
  (1, 9000040, 1800, 0, NOW() - INTERVAL 174 DAY), -- 1 전략 마니아 · 강철 평원 1914
  (1, 9000060, 720, 0, NOW() - INTERVAL 211 DAY), -- 1 전략 마니아 · 제국의 항로
  (1, 9000170, 720, 360, NOW() - INTERVAL 18 HOUR), -- 1 전략 마니아 · 콜드 하버 생존기
  (1, 9000180, 480, 180, NOW() - INTERVAL 35 HOUR), -- 1 전략 마니아 · Driftwood Isles
  (1, 9000190, 1200, 0, NOW() - INTERVAL 322 DAY), -- 1 전략 마니아 · Ashen Frontier
  (1, 9000520, 900, 0, NOW() - INTERVAL 359 DAY), -- 1 전략 마니아 · 작은 항구 마을
  (1, 9000420, 540, 0, NOW() - INTERVAL 396 DAY), -- 1 전략 마니아 · 잿빛 왕국의 기사
  (1, 9000780, 300, 0, NOW() - INTERVAL 33 DAY), -- 1 전략 마니아 · Vanguard Zero
  (1, 9000720, 180, 0, NOW() - INTERVAL 70 DAY), -- 1 전략 마니아 · Paper Lanterns
  (1, 9000620, 120, 0, NOW() - INTERVAL 107 DAY), -- 1 전략 마니아 · Pixel Pilgrim
  (1, 9000840, 45, 0, NOW() - INTERVAL 144 DAY), -- 1 전략 마니아 · The Quiet Ward
  (1, 9000740, 0, 0, NULL), -- 1 전략 마니아 · Tilt & Tide
  (1, 9000800, 0, 0, NULL), -- 1 전략 마니아 · Neon Breach
  (2, 9000290, 12600, 0, NOW() - INTERVAL 37 DAY), -- 2 로그라이크 탐험가 · 카드 던전: 무한 탑
  (2, 9000300, 5280, 0, NOW() - INTERVAL 74 DAY), -- 2 로그라이크 탐험가 · Spellforge Run
  (2, 9000310, 2700, 0, NOW() - INTERVAL 111 DAY), -- 2 로그라이크 탐험가 · Deckbound Wanderer
  (2, 9000320, 1800, 0, NOW() - INTERVAL 148 DAY), -- 2 로그라이크 탐험가 · 망령의 계단
  (2, 9000620, 2400, 0, NOW() - INTERVAL 185 DAY), -- 2 로그라이크 탐험가 · Pixel Pilgrim
  (2, 9000630, 1500, 0, NOW() - INTERVAL 222 DAY), -- 2 로그라이크 탐험가 · 그림자 정원
  (2, 9000640, 1080, 240, NOW() - INTERVAL 18 HOUR), -- 2 로그라이크 탐험가 · Cinder Climb
  (2, 9000430, 840, 540, NOW() - INTERVAL 35 HOUR), -- 2 로그라이크 탐험가 · Moonlit Oath
  (2, 9000750, 360, 0, NOW() - INTERVAL 333 DAY), -- 2 로그라이크 탐험가 · Quiet Gears
  (2, 9000790, 180, 0, NOW() - INTERVAL 370 DAY), -- 2 로그라이크 탐험가 · Arc Strike
  (2, 9000550, 120, 0, NOW() - INTERVAL 407 DAY), -- 2 로그라이크 탐험가 · 구름 농장
  (2, 9000860, 60, 0, NOW() - INTERVAL 44 DAY), -- 2 로그라이크 탐험가 · Hollowmere
  (2, 9000450, 0, 0, NULL), -- 2 로그라이크 탐험가 · 은빛 서약
  (4, 9000170, 3600, 600, NOW() - INTERVAL 6 HOUR), -- 4 협동 생존러 · 콜드 하버 생존기
  (4, 9000190, 4800, 0, NOW() - INTERVAL 96 DAY), -- 4 협동 생존러 · Ashen Frontier
  (4, 9000180, 2100, 240, NOW() - INTERVAL 40 HOUR), -- 4 협동 생존러 · Driftwood Isles
  (4, 9000250, 1320, 0, NOW() - INTERVAL 170 DAY), -- 4 협동 생존러 · Stormcairn
  (4, 9000200, 720, 0, NOW() - INTERVAL 207 DAY), -- 4 협동 생존러 · 얼음 아래 마을
  (4, 9000280, 1080, 0, NOW() - INTERVAL 244 DAY), -- 4 협동 생존러 · 얼어붙은 항로
  (4, 9000780, 2400, 0, NOW() - INTERVAL 281 DAY), -- 4 협동 생존러 · Vanguard Zero
  (4, 9000790, 900, 0, NOW() - INTERVAL 318 DAY), -- 4 협동 생존러 · Arc Strike
  (4, 9000840, 360, 0, NOW() - INTERVAL 355 DAY), -- 4 협동 생존러 · The Quiet Ward
  (4, 9001010, 300, 0, NOW() - INTERVAL 392 DAY), -- 4 협동 생존러 · Pocket Galaxy
  (4, 9001020, 120, 60, NOW() - INTERVAL 86 HOUR), -- 4 협동 생존러 · 작은 등대지기
  (4, 9001030, 0, 0, NULL), -- 4 협동 생존러 · Copper Bell
  (5, 9000520, 4200, 0, NOW() - INTERVAL 70 DAY), -- 5 느긋한 경영러 · 작은 항구 마을
  (5, 9000540, 2400, 0, NOW() - INTERVAL 107 DAY), -- 5 느긋한 경영러 · Bakery Street
  (5, 9000550, 3300, 480, NOW() - INTERVAL 40 HOUR), -- 5 느긋한 경영러 · 구름 농장
  (5, 9000580, 1200, 0, NOW() - INTERVAL 181 DAY), -- 5 느긋한 경영러 · Mossy Inn
  (5, 9000720, 720, 0, NOW() - INTERVAL 218 DAY), -- 5 느긋한 경영러 · Paper Lanterns
  (5, 9000730, 540, 0, NOW() - INTERVAL 255 DAY), -- 5 느긋한 경영러 · 조각 정원
  (5, 9000750, 360, 0, NOW() - INTERVAL 292 DAY); -- 5 느긋한 경영러 · Quiet Gears

INSERT INTO wishlist (user_id, steam_app_id) VALUES
  (1, 9000070), -- 1 전략 마니아 · Ember Kingdoms
  (1, 9000080), -- 1 전략 마니아 · Saltmarsh Settlers
  (1, 9000220), -- 1 전략 마니아 · Lantern Woods
  (1, 9000430), -- 1 전략 마니아 · Moonlit Oath
  (1, 9000530), -- 1 전략 마니아 · Tram City Builder
  (1, 9000090), -- 1 전략 마니아 · Northwatch Tactics
  (1, 9000100), -- 1 전략 마니아 · 레드 메사 개척기
  (2, 9000330), -- 2 로그라이크 탐험가 · Rogue Lantern
  (2, 9000340), -- 2 로그라이크 탐험가 · Gambit Spire
  (2, 9000680), -- 2 로그라이크 탐험가 · Echo Vault
  (2, 9000440), -- 2 로그라이크 탐험가 · The Ninth Ember
  (2, 9000650), -- 2 로그라이크 탐험가 · Moonwell Depths
  (2, 9000360), -- 2 로그라이크 탐험가 · 열두 번째 문
  (4, 9000220), -- 4 협동 생존러 · Lantern Woods
  (4, 9000240), -- 4 협동 생존러 · Wildbloom Camp
  (4, 9000260), -- 4 협동 생존러 · Hearthwild
  (4, 9000810), -- 4 협동 생존러 · 블랙 레인 작전
  (5, 9000530), -- 5 느긋한 경영러 · Tram City Builder
  (5, 9000560), -- 5 느긋한 경영러 · Harbor Lights Tycoon
  (5, 9000590), -- 5 느긋한 경영러 · 산골 온천 경영기
  (5, 9000760); -- 5 느긋한 경영러 · Mosaic Mind

INSERT INTO discounted_game (country_code, itad_game_id, title, type, regular_price, sale_price, discount_rate,
                             store_low_price, currency, expires_at, image_url, deal_url, fetched_at) VALUES
  ('KR', '019066af-0736-7127-b884-00009e3779b1', 'Iron Crown: Dominion', 'game', 5500, 1870, 66, 1430, 'KRW', NOW() + INTERVAL 173 HOUR, NULL, 'https://example.com/deals/kr/019066af-0736-7127-b884-00009e3779b1', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01900e2d-10a7-719c-8601-00003c6ef362', '별빛 개척지', 'game', 5500, 2750, 50, 1920, 'KRW', NOW() + INTERVAL 269 HOUR, NULL, 'https://example.com/deals/kr/01900e2d-10a7-719c-8601-00003c6ef362', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190d9d4-9f85-7440-ae7c-0000daa66d13', 'Hexfall Empires', 'game', 27000, 6750, 75, 4570, 'KRW', NOW() + INTERVAL 287 HOUR, NULL, 'https://example.com/deals/kr/0190d9d4-9f85-7440-ae7c-0000daa66d13', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01902fd8-f3b3-7549-8119-000078dde6c4', '강철 평원 1914', 'game', 16500, 11060, 33, 11060, 'KRW', NULL, NULL, 'https://example.com/deals/kr/01902fd8-f3b3-7549-8119-000078dde6c4', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01906929-d5d2-73f9-b5d7-000017156075', 'Deepcore Colony', 'game', 16500, 11060, 33, 7190, 'KRW', NOW() + INTERVAL 199 HOUR, NULL, 'https://example.com/deals/kr/01906929-d5d2-73f9-b5d7-000017156075', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190e960-28e0-70fa-b786-0000538453d7', 'Ember Kingdoms', 'game', 50000, 12500, 75, 12500, 'KRW', NOW() + INTERVAL 52 HOUR, NULL, 'https://example.com/deals/kr/0190e960-28e0-70fa-b786-0000538453d7', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01909261-6171-7bbe-aa9a-0000f1bbcd88', 'Saltmarsh Settlers', 'game', 66000, 26400, 60, 17840, 'KRW', NOW() + INTERVAL 12 HOUR, NULL, 'https://example.com/deals/kr/01909261-6171-7bbe-aa9a-0000f1bbcd88', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190301e-c150-73ad-b9cd-00008ff34739', 'Northwatch Tactics', 'game', 27000, 10800, 60, 9410, 'KRW', NOW() + INTERVAL 278 HOUR, NULL, 'https://example.com/deals/kr/0190301e-c150-73ad-b9cd-00008ff34739', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190d945-3be2-794e-bd4b-00002e2ac0ea', '레드 메사 개척기', 'game', 38000, 30400, 20, 27540, 'KRW', NOW() + INTERVAL 308 HOUR, NULL, 'https://example.com/deals/kr/0190d945-3be2-794e-bd4b-00002e2ac0ea', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01909551-5102-754f-b3f7-0000cc623a9b', 'Frostline Dominion', 'game', 38000, 19000, 50, 12780, 'KRW', NOW() + INTERVAL 140 HOUR, NULL, 'https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190041e-7c30-7594-a9cf-00006a99b44c', '왕좌의 지도', 'game', 43000, 32250, 25, 32250, 'KRW', NOW() + INTERVAL 222 HOUR, NULL, 'https://example.com/deals/kr/0190041e-7c30-7594-a9cf-00006a99b44c', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190835a-5d03-79fc-ba64-000008d12dfd', 'Brass & Steam Republic', 'game', 55000, 18700, 66, 18700, 'KRW', NOW() + INTERVAL 136 HOUR, NULL, 'https://example.com/deals/kr/0190835a-5d03-79fc-ba64-000008d12dfd', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019048de-3d82-7e95-b8c6-0000a708a7ae', 'Tidecaller Empires', 'game', 11000, 4400, 60, 3110, 'KRW', NOW() + INTERVAL 244 HOUR, NULL, 'https://example.com/deals/kr/019048de-3d82-7e95-b8c6-0000a708a7ae', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01903b8d-0df4-7dc0-9cd9-00004540215f', '황무지 정착민', 'game', 55000, 5500, 90, 5500, 'KRW', NOW() + INTERVAL 142 HOUR, NULL, 'https://example.com/deals/kr/01903b8d-0df4-7dc0-9cd9-00004540215f', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190603c-a522-7361-8edc-0000e3779b10', 'Starward Colonies', 'game', 27000, 5400, 80, 5400, 'KRW', NOW() + INTERVAL 94 HOUR, NULL, 'https://example.com/deals/kr/0190603c-a522-7361-8edc-0000e3779b10', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901674-ed13-789d-8a7d-00001fe68e72', 'Driftwood Isles', 'game', 16500, 11060, 33, 6670, 'KRW', NOW() + INTERVAL 60 HOUR, NULL, 'https://example.com/deals/kr/01901674-ed13-789d-8a7d-00001fe68e72', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019000a5-88da-7327-88d1-0000be1e0823', 'Ashen Frontier', 'game', 43000, 10750, 75, 8090, 'KRW', NOW() + INTERVAL 274 HOUR, NULL, 'https://example.com/deals/kr/019000a5-88da-7327-88d1-0000be1e0823', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01903014-20b8-74a9-9e43-00005c5581d4', '얼음 아래 마을', 'game', 16500, 2480, 85, 1660, 'KRW', NOW() + INTERVAL 55 HOUR, NULL, 'https://example.com/deals/kr/01903014-20b8-74a9-9e43-00005c5581d4', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901012-f51f-71f1-9400-0000fa8cfb85', 'Verdant Ruins', 'game', 11000, 8800, 20, 8800, 'KRW', NOW() + INTERVAL 53 HOUR, NULL, 'https://example.com/deals/kr/01901012-f51f-71f1-9400-0000fa8cfb85', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01909711-ef14-767f-a102-000098c47536', 'Lantern Woods', 'game', 66000, 39600, 40, 27890, 'KRW', NOW() + INTERVAL 277 HOUR, NULL, 'https://example.com/deals/kr/01909711-ef14-767f-a102-000098c47536', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190ccab-71a8-7527-ba08-000036fbeee7', '붉은 사막의 밤', 'game', 55000, 8250, 85, 6000, 'KRW', NOW() + INTERVAL 81 HOUR, NULL, 'https://example.com/deals/kr/0190ccab-71a8-7527-ba08-000036fbeee7', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01907e58-68a0-7632-8265-0000d5336898', 'Wildbloom Camp', 'game', 5500, 830, 85, 830, 'KRW', NOW() + INTERVAL 266 HOUR, NULL, 'https://example.com/deals/kr/01907e58-68a0-7632-8265-0000d5336898', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01904ffd-c4bd-75bf-ad42-0000736ae249', 'Stormcairn', 'game', 43000, 38700, 10, 33960, 'KRW', NOW() + INTERVAL 146 HOUR, NULL, 'https://example.com/deals/kr/01904ffd-c4bd-75bf-ad42-0000736ae249', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190b0d0-821d-715b-a960-0000afd9d5ab', 'Ironbark Outpost', 'game', 5500, 2200, 60, 2080, 'KRW', NOW() + INTERVAL 288 HOUR, NULL, 'https://example.com/deals/kr/0190b0d0-821d-715b-a960-0000afd9d5ab', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01903472-4748-770f-b98d-0000ec48c90d', '카드 던전: 무한 탑', 'game', 11000, 7370, 33, 5910, 'KRW', NOW() + INTERVAL 17 HOUR, NULL, 'https://example.com/deals/kr/01903472-4748-770f-b98d-0000ec48c90d', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01904a1b-2100-74f1-ac88-00008a8042be', 'Spellforge Run', 'game', 11000, 2200, 80, 1630, 'KRW', NOW() + INTERVAL 13 HOUR, NULL, 'https://example.com/deals/kr/01904a1b-2100-74f1-ac88-00008a8042be', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901b7a-bf4d-7e6d-88bd-0000c6ef3620', '망령의 계단', 'game', 66000, 9900, 85, 8570, 'KRW', NOW() + INTERVAL 55 HOUR, NULL, 'https://example.com/deals/kr/01901b7a-bf4d-7e6d-88bd-0000c6ef3620', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190efcc-189a-7d8e-8ba9-00006526afd1', 'Rogue Lantern', 'game', 66000, 44220, 33, 44220, 'KRW', NOW() + INTERVAL 37 HOUR, NULL, 'https://example.com/deals/kr/0190efcc-189a-7d8e-8ba9-00006526afd1', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019085ad-d7b1-7b53-b225-0000035e2982', 'Gambit Spire', 'game', 27000, 21600, 20, 16690, 'KRW', NULL, NULL, 'https://example.com/deals/kr/019085ad-d7b1-7b53-b225-0000035e2982', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901f4a-4f6f-7f31-9b91-0000a195a333', 'Hollow Draw', 'game', 33000, 8250, 75, 6010, 'KRW', NOW() + INTERVAL 194 HOUR, NULL, 'https://example.com/deals/kr/01901f4a-4f6f-7f31-9b91-0000a195a333', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190c447-8cfc-78d0-a226-00003fcd1ce4', '열두 번째 문', 'game', 38000, 28500, 25, 28500, 'KRW', NOW() + INTERVAL 88 HOUR, NULL, 'https://example.com/deals/kr/0190c447-8cfc-78d0-a226-00003fcd1ce4', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190fe5f-f6a2-743e-811e-0000de049695', 'Rune Gambit', 'game', 43000, 25800, 40, 20570, 'KRW', NOW() + INTERVAL 72 HOUR, NULL, 'https://example.com/deals/kr/0190fe5f-f6a2-743e-811e-0000de049695', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901d96-4c65-7b39-a757-00007c3c1046', '덱 마스터 아레나', 'game', 5500, 3690, 33, 2620, 'KRW', NOW() + INTERVAL 194 HOUR, NULL, 'https://example.com/deals/kr/01901d96-4c65-7b39-a757-00007c3c1046', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019029e4-c774-7f01-aec4-00001a7389f7', 'Cursed Cartographer', 'game', 55000, 27500, 50, 23780, 'KRW', NOW() + INTERVAL 236 HOUR, NULL, 'https://example.com/deals/kr/019029e4-c774-7f01-aec4-00001a7389f7', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190f59e-cda8-7bc0-a056-0000b8ab03a8', 'Lucky Hex', 'game', 16500, 1650, 90, 1380, 'KRW', NOW() + INTERVAL 83 HOUR, NULL, 'https://example.com/deals/kr/0190f59e-cda8-7bc0-a056-0000b8ab03a8', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190bc61-90f3-70f5-b968-000056e27d59', 'Ninefold Crypt', 'game', 55000, 49500, 10, 49500, 'KRW', NOW() + INTERVAL 105 HOUR, NULL, 'https://example.com/deals/kr/0190bc61-90f3-70f5-b968-000056e27d59', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01907987-b1e7-7c9b-ae0a-0000935170bb', 'Moonlit Oath', 'game', 16500, 3300, 80, 3300, 'KRW', NOW() + INTERVAL 122 HOUR, NULL, 'https://example.com/deals/kr/01907987-b1e7-7c9b-ae0a-0000935170bb', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01905c19-b96d-799b-8961-00003188ea6c', 'The Ninth Ember', 'game', 66000, 52800, 20, 52800, 'KRW', NOW() + INTERVAL 16 HOUR, NULL, 'https://example.com/deals/kr/01905c19-b96d-799b-8961-00003188ea6c', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019072c3-eaff-7635-8058-0000cfc0641d', '은빛 서약', 'game', 33000, 24750, 25, 24750, 'KRW', NULL, NULL, 'https://example.com/deals/kr/019072c3-eaff-7635-8058-0000cfc0641d', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190b1af-c8fe-75fc-a2a2-00006df7ddce', 'Tidebound Saga', 'game', 66000, 16500, 75, 13850, 'KRW', NOW() + INTERVAL 176 HOUR, NULL, 'https://example.com/deals/kr/0190b1af-c8fe-75fc-a2a2-00006df7ddce', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01900e2c-2ec5-7c50-8d44-0000aa66d130', '물의 도시 연대기', 'game', 33000, 24750, 25, 18320, 'KRW', NOW() + INTERVAL 183 HOUR, NULL, 'https://example.com/deals/kr/01900e2c-2ec5-7c50-8d44-0000aa66d130', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01902fd8-c89e-707b-9db7-0000e6d5c492', 'Thornwall Chronicle', 'game', 43000, 8600, 80, 5990, 'KRW', NOW() + INTERVAL 298 HOUR, NULL, 'https://example.com/deals/kr/01902fd8-c89e-707b-9db7-0000e6d5c492', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190d767-a32c-7fdd-91ff-00002344b7f4', '작은 항구 마을', 'game', 5500, 4130, 25, 2400, 'KRW', NOW() + INTERVAL 5 HOUR, NULL, 'https://example.com/deals/kr/0190d767-a32c-7fdd-91ff-00002344b7f4', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190a9c9-f5a5-7543-bb93-0000fdeb2507', '구름 농장', 'game', 55000, 22000, 60, 14500, 'KRW', NOW() + INTERVAL 8 HOUR, NULL, 'https://example.com/deals/kr/0190a9c9-f5a5-7543-bb93-0000fdeb2507', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190c936-ecbc-73ec-b765-00009c229eb8', 'Harbor Lights Tycoon', 'game', 33000, 3300, 90, 2590, 'KRW', NULL, NULL, 'https://example.com/deals/kr/0190c936-ecbc-73ec-b765-00009c229eb8', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01909afd-9c76-73c8-850c-00003a5a1869', 'Greenline Metro', 'game', 33000, 22110, 33, 17340, 'KRW', NOW() + INTERVAL 119 HOUR, NULL, 'https://example.com/deals/kr/01909afd-9c76-73c8-850c-00003a5a1869', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190c962-3066-72fa-bf97-0000d891921a', 'Mossy Inn', 'game', 27000, 16200, 40, 15080, 'KRW', NOW() + INTERVAL 127 HOUR, NULL, 'https://example.com/deals/kr/0190c962-3066-72fa-bf97-0000d891921a', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190d7db-1a1b-78b7-a8da-0000b337ff2d', 'Canal Town Planner', 'game', 66000, 39600, 40, 34240, 'KRW', NOW() + INTERVAL 226 HOUR, NULL, 'https://example.com/deals/kr/0190d7db-1a1b-78b7-a8da-0000b337ff2d', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190a18d-6d06-7599-b40c-0000516f78de', 'Pixel Pilgrim', 'game', 55000, 22000, 60, 18780, 'KRW', NULL, NULL, 'https://example.com/deals/kr/0190a18d-6d06-7599-b40c-0000516f78de', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01902f1b-5139-77e9-812b-00008dde6c40', 'Cinder Climb', 'game', 66000, 26400, 60, 25070, 'KRW', NULL, NULL, 'https://example.com/deals/kr/01902f1b-5139-77e9-812b-00008dde6c40', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901c54-2628-7446-be7f-00002c15e5f1', 'Moonwell Depths', 'game', 22000, 4400, 80, 3900, 'KRW', NULL, NULL, 'https://example.com/deals/kr/01901c54-2628-7446-be7f-00002c15e5f1', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01907cb6-0167-7b6c-8c20-0000ca4d5fa2', 'Rustbucket Run', 'game', 5500, 2200, 60, 1840, 'KRW', NOW() + INTERVAL 248 HOUR, NULL, 'https://example.com/deals/kr/01907cb6-0167-7b6c-8c20-0000ca4d5fa2', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901dd2-48cd-7d9e-9248-000006bc5304', 'Echo Vault', 'game', 22000, 7480, 66, 5560, 'KRW', NOW() + INTERVAL 282 HOUR, NULL, 'https://example.com/deals/kr/01901dd2-48cd-7d9e-9248-000006bc5304', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190147d-9718-7494-9b33-0000432b4666', '8비트 기사단', 'game', 5500, 2200, 60, 1340, 'KRW', NOW() + INTERVAL 182 HOUR, NULL, 'https://example.com/deals/kr/0190147d-9718-7494-9b33-0000432b4666', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190a683-aaf7-720e-be55-0000e162c017', 'Skyhook Runner', 'game', 55000, 22000, 60, 13600, 'KRW', NOW() + INTERVAL 269 HOUR, NULL, 'https://example.com/deals/kr/0190a683-aaf7-720e-be55-0000e162c017', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01908986-8196-785d-8aa4-0000bc092d2a', 'Tilt & Tide', 'game', 11000, 5500, 50, 5500, 'KRW', NOW() + INTERVAL 286 HOUR, NULL, 'https://example.com/deals/kr/01908986-8196-785d-8aa4-0000bc092d2a', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190c744-f6f6-7f7a-b268-00005a40a6db', 'Quiet Gears', 'game', 27000, 4050, 85, 4050, 'KRW', NOW() + INTERVAL 182 HOUR, NULL, 'https://example.com/deals/kr/0190c744-f6f6-7f7a-b268-00005a40a6db', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190a1f9-6ebd-7be9-848a-000096af9a3d', '빛의 퍼즐 상자', 'game', 11000, 4400, 60, 4400, 'KRW', NOW() + INTERVAL 301 HOUR, NULL, 'https://example.com/deals/kr/0190a1f9-6ebd-7be9-848a-000096af9a3d', NOW() - INTERVAL 23 MINUTE),
  ('KR', '019019de-b031-7a14-9cd1-0000d31e8d9f', 'Arc Strike', 'game', 43000, 38700, 10, 35700, 'KRW', NOW() + INTERVAL 229 HOUR, NULL, 'https://example.com/deals/kr/019019de-b031-7a14-9cd1-0000d31e8d9f', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190da1f-54f3-7e39-809d-000071560750', 'Neon Breach', 'game', 55000, 44000, 20, 44000, 'KRW', NOW() + INTERVAL 171 HOUR, NULL, 'https://example.com/deals/kr/0190da1f-54f3-7e39-809d-000071560750', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190a4fd-5148-7d75-a13f-00000f8d8101', '블랙 레인 작전', 'game', 55000, 13750, 75, 13750, 'KRW', NULL, NULL, 'https://example.com/deals/kr/0190a4fd-5148-7d75-a13f-00000f8d8101', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01900fe7-1e36-7803-af43-0000adc4fab2', 'Ricochet League', 'game', 66000, 26400, 60, 24160, 'KRW', NULL, NULL, 'https://example.com/deals/kr/01900fe7-1e36-7803-af43-0000adc4fab2', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190328c-31da-7e05-8830-0000ea33ee14', 'The Quiet Ward', 'game', 16500, 4130, 75, 4130, 'KRW', NOW() + INTERVAL 291 HOUR, NULL, 'https://example.com/deals/kr/0190328c-31da-7e05-8830-0000ea33ee14', NOW() - INTERVAL 23 MINUTE),
  ('KR', '0190ce27-a7a5-78a6-8ea7-0000886b67c5', '검은 숲 산장', 'game', 55000, 49500, 10, 33640, 'KRW', NOW() + INTERVAL 119 HOUR, NULL, 'https://example.com/deals/kr/0190ce27-a7a5-78a6-8ea7-0000886b67c5', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01908cd9-9f00-70e5-afe7-000026a2e176', 'Hollowmere', 'game', 33000, 16500, 50, 16500, 'KRW', NOW() + INTERVAL 218 HOUR, NULL, 'https://example.com/deals/kr/01908cd9-9f00-70e5-afe7-000026a2e176', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01900a61-64b4-7abd-9908-0000c4da5b27', 'Static Hours', 'game', 27000, 4050, 85, 4050, 'KRW', NOW() + INTERVAL 257 HOUR, NULL, 'https://example.com/deals/kr/01900a61-64b4-7abd-9908-0000c4da5b27', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01903515-56ac-7489-a19e-00006311d4d8', '지하 7층', 'game', 11000, 5500, 50, 5500, 'KRW', NOW() + INTERVAL 109 HOUR, NULL, 'https://example.com/deals/kr/01903515-56ac-7489-a19e-00006311d4d8', NOW() - INTERVAL 23 MINUTE),
  ('KR', '01901c92-2306-7cda-a0ab-00003b07d244', 'Iron Crown: Dominion 시즌 패스', 'dlc', 22000, 11000, 50, 11000, 'KRW', NOW() + INTERVAL 296 HOUR, NULL, 'https://example.com/deals/kr/01901c92-2306-7cda-a0ab-00003b07d244', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (DLC)
  ('KR', '01902f23-7b00-75c0-afcc-0000d93f4bf5', '인디 퍼즐 번들 12', 'package', 33000, 4950, 85, 3710, 'KRW', NOW() + INTERVAL 123 HOUR, NULL, 'https://example.com/deals/kr/01902f23-7b00-75c0-afcc-0000d93f4bf5', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (번들)
  ('KR', '0190dbda-4609-7a32-a223-00007776c5a6', 'Retro Arcade Collection', 'game', 11000, 2200, 80, 1430, 'KRW', NOW() + INTERVAL 105 HOUR, NULL, 'https://example.com/deals/kr/0190dbda-4609-7a32-a223-00007776c5a6', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('KR', '0190ad78-f568-7969-890b-000015ae3f57', 'Sky Racer Turbo', 'game', 16500, 1650, 90, 1650, 'KRW', NOW() + INTERVAL 124 HOUR, NULL, 'https://example.com/deals/kr/0190ad78-f568-7969-890b-000015ae3f57', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('KR', '01903387-b421-73e3-a549-0000b3e5b908', '몬스터 농장 키우기', 'game', 11000, 4400, 60, 4400, 'KRW', NOW() + INTERVAL 30 HOUR, NULL, 'https://example.com/deals/kr/01903387-b421-73e3-a549-0000b3e5b908', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('KR', '01907407-6c22-736a-b616-0000521d32b9', 'Dungeon Chef', 'game', 5500, 3300, 40, 2270, 'KRW', NOW() + INTERVAL 41 HOUR, NULL, 'https://example.com/deals/kr/01907407-6c22-736a-b616-0000521d32b9', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('KR', '019098ec-b73a-7c21-b47f-0000f054ac6a', 'Galaxy Miner Deluxe', 'game', 22000, 5500, 75, 4800, 'KRW', NULL, NULL, 'https://example.com/deals/kr/019098ec-b73a-7c21-b47f-0000f054ac6a', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('KR', '01908667-e59b-7fcd-a11c-00008e8c261b', 'Lost Signal: Remastered', 'game', 27000, 9180, 66, 9180, 'KRW', NOW() + INTERVAL 149 HOUR, NULL, 'https://example.com/deals/kr/01908667-e59b-7fcd-a11c-00008e8c261b', NOW() - INTERVAL 23 MINUTE), -- 게임 테이블에 없음 (게임)
  ('US', '019066af-0736-7127-b884-00009e3779b1', 'Iron Crown: Dominion', 'game', 4.99, 2.20, 56, NULL, 'USD', NOW() + INTERVAL 179 HOUR, NULL, 'https://example.com/deals/us/019066af-0736-7127-b884-00009e3779b1', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190e960-28e0-70fa-b786-0000538453d7', 'Ember Kingdoms', 'game', 44.99, 11.25, 75, 9.56, 'USD', NOW() + INTERVAL 58 HOUR, NULL, 'https://example.com/deals/us/0190e960-28e0-70fa-b786-0000538453d7', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190041e-7c30-7594-a9cf-00006a99b44c', '왕좌의 지도', 'game', 39.99, 29.99, 25, 25.49, 'USD', NOW() + INTERVAL 228 HOUR, NULL, 'https://example.com/deals/us/0190041e-7c30-7594-a9cf-00006a99b44c', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01901674-ed13-789d-8a7d-00001fe68e72', 'Driftwood Isles', 'game', 14.99, 11.54, 23, 9.81, 'USD', NOW() + INTERVAL 66 HOUR, NULL, 'https://example.com/deals/us/01901674-ed13-789d-8a7d-00001fe68e72', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190ccab-71a8-7527-ba08-000036fbeee7', '붉은 사막의 밤', 'game', 49.99, 7.50, 85, NULL, 'USD', NOW() + INTERVAL 87 HOUR, NULL, 'https://example.com/deals/us/0190ccab-71a8-7527-ba08-000036fbeee7', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01904a1b-2100-74f1-ac88-00008a8042be', 'Spellforge Run', 'game', 9.99, 2.00, 80, 1.70, 'USD', NOW() + INTERVAL 19 HOUR, NULL, 'https://example.com/deals/us/01904a1b-2100-74f1-ac88-00008a8042be', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190c447-8cfc-78d0-a226-00003fcd1ce4', '열두 번째 문', 'game', 34.99, 29.74, 15, 25.28, 'USD', NOW() + INTERVAL 94 HOUR, NULL, 'https://example.com/deals/us/0190c447-8cfc-78d0-a226-00003fcd1ce4', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190bc61-90f3-70f5-b968-000056e27d59', 'Ninefold Crypt', 'game', 49.99, 44.99, 10, 38.24, 'USD', NOW() + INTERVAL 111 HOUR, NULL, 'https://example.com/deals/us/0190bc61-90f3-70f5-b968-000056e27d59', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01900e2c-2ec5-7c50-8d44-0000aa66d130', '물의 도시 연대기', 'game', 29.99, 22.49, 25, NULL, 'USD', NOW() + INTERVAL 189 HOUR, NULL, 'https://example.com/deals/us/01900e2c-2ec5-7c50-8d44-0000aa66d130', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01909afd-9c76-73c8-850c-00003a5a1869', 'Greenline Metro', 'game', 29.99, 23.09, 23, 19.63, 'USD', NOW() + INTERVAL 125 HOUR, NULL, 'https://example.com/deals/us/01909afd-9c76-73c8-850c-00003a5a1869', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01901c54-2628-7446-be7f-00002c15e5f1', 'Moonwell Depths', 'game', 19.99, 4.00, 80, 3.40, 'USD', NULL, NULL, 'https://example.com/deals/us/01901c54-2628-7446-be7f-00002c15e5f1', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01908986-8196-785d-8aa4-0000bc092d2a', 'Tilt & Tide', 'game', 9.99, 5.00, 50, 4.25, 'USD', NOW() + INTERVAL 292 HOUR, NULL, 'https://example.com/deals/us/01908986-8196-785d-8aa4-0000bc092d2a', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '0190a4fd-5148-7d75-a13f-00000f8d8101', '블랙 레인 작전', 'game', 49.99, 17.50, 65, NULL, 'USD', NULL, NULL, 'https://example.com/deals/us/0190a4fd-5148-7d75-a13f-00000f8d8101', NOW() - INTERVAL 41 MINUTE), -- 같은 게임의 미국 할인
  ('US', '01900a61-64b4-7abd-9908-0000c4da5b27', 'Static Hours', 'game', 24.99, 3.75, 85, 3.19, 'USD', NOW() + INTERVAL 263 HOUR, NULL, 'https://example.com/deals/us/01900a61-64b4-7abd-9908-0000c4da5b27', NOW() - INTERVAL 41 MINUTE); -- 같은 게임의 미국 할인

COMMIT;
