// 요청 간격 두기: 요청을 줄 세워 하나씩 내보내고, 앞 요청이 실제로 나간 시각에서 gapMs가 지나야 다음을 내보낸다.
// 요청이 동시에 와도, 앞 요청이 이벤트 루프 때문에 조금 늦게 나가도 간격이 gapMs보다 좁아지지 않는다.
// 서버 프로세스 하나 안에서만 지켜진다
export function spacer(gapMs: number) {
  let lastAt = 0;
  let line: Promise<void> = Promise.resolve();
  return function waitTurn(): Promise<void> {
    const turn = line.then(async () => {
      // setTimeout은 이벤트 루프 시계 기준이라 몇 ms 일찍 깨기도 한다. 시각이 될 때까지 다시 기다린다
      for (let left = lastAt + gapMs - Date.now(); left > 0; left = lastAt + gapMs - Date.now()) {
        await new Promise((r) => setTimeout(r, left));
      }
      lastAt = Date.now();
    });
    line = turn;
    return turn;
  };
}
