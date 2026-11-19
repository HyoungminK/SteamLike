/**
 * 화면에서 입장하거나, 새로고침하거나, 게임 상세를 열거나, 게임을 검색할 때 Steam이나 ITAD에 묻는 요청은
 * 이 파일을 거쳐 일정한 간격으로 나간다.
 *
 * 하는 일
 * 1. 요청을 줄 세워 하나씩 내보낸다.
 * 2. 앞 요청이 실제로 나간 시각에서 정한 간격이 지나야 다음 요청을 내보낸다.
 * 3. 요청이 동시에 몰려도, 앞 요청이 조금 늦게 나가도 간격이 좁아지지 않는다.
 *
 * Steam과 ITAD는 짧은 시간에 요청이 몰리면 429(요청이 너무 많음)로 막는다. 그래서 간격을 지킨다.
 * 이 간격은 서버 프로그램 하나 안에서만 지켜진다. 서버를 두 개 켜면 서로의 요청은 모른다.
 */

/**
 * 간격 지키기 도구를 만든다. gapMs는 요청 사이 간격(밀리초)이다.
 * 돌려받은 waitTurn을 요청 바로 앞에서 await하면 자기 차례가 될 때까지 기다린다.
 * Steam은 0.4초, ITAD는 0.32초로 따로 만들어 쓴다.
 * Promise는 "나중에 끝날 일"을 나타내는 값이다. await는 그 일이 끝날 때까지 기다린다.
 */
export function spacer(gapMs: number) {
  let lastAt = 0; // 마지막 요청이 나간 시각이다
  let line: Promise<void> = Promise.resolve(); // 줄의 맨 끝이다. 새 요청은 이 뒤에 선다
  return function waitTurn(): Promise<void> {
    const turn = line.then(async () => {
      // setTimeout은 정한 시간보다 몇 밀리초 일찍 깨기도 한다. 그래서 정한 시각이 될 때까지 다시 기다린다
      for (let left = lastAt + gapMs - Date.now(); left > 0; left = lastAt + gapMs - Date.now()) {
        await new Promise((r) => setTimeout(r, left));
      }
      lastAt = Date.now(); // 지금 나간다고 적는다
    });
    line = turn; // 다음 요청은 이 요청 뒤에 선다
    return turn;
  };
}
