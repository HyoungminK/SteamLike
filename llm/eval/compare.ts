// LLM이 만든 SQL의 결과와 기준 SQL의 결과를 비교한다.
//   행 수: 두 결과의 행 수가 같은가 (llm/README.md 의 기준)
//   내용: 기준 결과 첫 열의 값(보통 게임 제목, 개수)이 LLM 결과 어딘가에 모두 있는가
// 열 이름이나 열 순서가 달라도 같은 답이면 맞은 것으로 본다.

export interface Rows {
  rows: Record<string, unknown>[];
}

export interface Comparison {
  rowCount: boolean;
  content: boolean;
  pass: boolean;
  refRows: number;
  genRows: number;
}

export function norm(v: unknown): string {
  if (v === null || v === undefined) return '∅';
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()))) {
    return String(Number(v)); // 38, '38', '38.00' 을 같게
  }
  return String(v).trim().toLowerCase();
}

export function compareResults(ref: Rows, gen: Rows): Comparison {
  const rowCount = ref.rows.length === gen.rows.length;
  const genValues = new Set<string>();
  for (const r of gen.rows) for (const v of Object.values(r)) genValues.add(norm(v));
  const keys = ref.rows.map((r) => norm(Object.values(r)[0]));
  const content = keys.every((k) => genValues.has(k));
  return { rowCount, content, pass: rowCount && content, refRows: ref.rows.length, genRows: gen.rows.length };
}
