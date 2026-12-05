// 영상코드 추출과 중복 판정

// 일반 공백, 탭, 전각 공백(U+3000), NBSP 등 모든 공백류
const WS = /[\s　 ]+/u;

export function stripExt(name) {
  const s = String(name ?? "").trim();
  const i = s.lastIndexOf(".");

  // 점이 맨 앞이거나 확장자가 너무 길면 확장자로 보지 않음
  if (i <= 0 || s.length - i > 6) return s;
  return s.slice(0, i);
}

export function extractCode(name) {
  const s = String(name ?? "").replace(/^[\s　 ]+|[\s　 ]+$/gu, "");
  if (!s) return "";
  const first = s.split(WS)[0];

  // 공백 없이 파일명만 있는 경우 확장자는 코드에서 뺌
  return first === s ? stripExt(first) : first;
}

export function normCode(code) {
  return String(code ?? "").replace(/^[\s　 ]+|[\s　 ]+$/gu, "").toUpperCase();
}

export function normName(name) {
  return stripExt(name).replace(/[\s　 ]+/gu, " ").trim().toUpperCase();
}

// 목록 코드가 영상코드를 포함하면 같은 영상으로 봄. 예) ABC-123은 ABC-123·ABC-12345와 겹치고 ABCD-123과는 안 겹침
export function codeMatches(code, listCode) {
  const c = normCode(code);
  return !!c && normCode(listCode).includes(c);
}

// entry: 파일목록 항목 { code, filename? }. 반환: "dup" | null
// 목록 코드가 영상코드를 포함하면 파일명과 관계없이 중복으로 판정함
export function classify(filename, entry) {
  return entry && codeMatches(extractCode(filename), entry.code) ? "dup" : null;
}

export const LABELS = { dup: "[중복]" };
