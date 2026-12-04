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

// entry: 파일목록 항목 { code, filename? }. 반환: "dup" | "similar" | "registered" | null
export function classify(filename, entry) {
  if (!entry) return null;
  if (!entry.filename) return "registered";
  return normName(entry.filename) === normName(filename) ? "dup" : "similar";
}

export const LABELS = { dup: "[중복]", similar: "[유사]", registered: "[등록]" };
