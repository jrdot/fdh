// 파일명 정리. chrome.downloads가 거부하는 문자·예약어를 처리함

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

export function sanitize(name, fallback = "video") {
  let s = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"/\\|?*~]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!s || RESERVED.test(s)) s = fallback;

  // 경로 길이 한계를 피하려고 200자로 자름
  return s.slice(0, 200).trim();
}

export function withExt(base, ext) {
  const b = sanitize(base);
  return b.toLowerCase().endsWith("." + ext) ? b : `${b}.${ext}`;
}

// 하위 폴더 포함 상대 경로 정리. 각 단계별로 sanitize
export function joinDir(dir, file) {
  const parts = String(dir ?? "").split(/[\\/]+/).map((p) => sanitize(p, "")).filter(Boolean);
  return [...parts, file].join("/");
}

export function extFromUrl(url) {
  try {
    const m = new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : "";
  } catch { return ""; }
}
