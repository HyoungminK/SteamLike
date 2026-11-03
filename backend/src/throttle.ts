// 요청 간격 두기: 부를 때마다 차례를 먼저 잡아 두므로, 요청이 동시에 와도 gapMs씩 벌어진다.
// 서버 프로세스 하나 안에서만 지켜진다
export function spacer(gapMs: number) {
  let lastAt = 0;
  return async function waitTurn() {
    const now = Date.now();
    const at = Math.max(now, lastAt + gapMs);
    lastAt = at;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
}
