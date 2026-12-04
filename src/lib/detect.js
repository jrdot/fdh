// 응답 분류 (VDH 동작 분석 참고: content-type·URL 기반 감지, 500KB 미만 무시, 세그먼트 무시)

export const MIN_DIRECT_BYTES = 500 * 1024;

const SEGMENT_EXT = /\.(ts|m4s|aac|m4a|cmfv|cmfa|vtt|webvtt|key)(\?|$)/i;
const MEDIA_EXT = /\.(mp4|m4v|webm|mkv|mov|flv|avi|mp3|ogg|ogv|wav|flac)(\?|$)/i;

export function header(headers, name) {
  const n = name.toLowerCase();
  const h = (headers || []).find((x) => x.name.toLowerCase() === n);
  return h ? h.value ?? "" : "";
}

// 반환: "hls" | "dash" | "direct" | null
export function classifyResponse({ url, type, responseHeaders, statusCode }) {
  if (statusCode && (statusCode < 200 || statusCode >= 400)) return null;
  const ct = header(responseHeaders, "content-type").toLowerCase();
  const path = (() => { try { return new URL(url).pathname; } catch { return url; } })();

  if (ct.includes("mpegurl") || /\.m3u8$/i.test(path)) return "hls";
  if (ct.includes("dash+xml") || /\.mpd$/i.test(path)) return "dash";
  if (SEGMENT_EXT.test(path) || ct.includes("mp2t")) return null;

  const isMediaType = /^(video|audio)\//.test(ct) || type === "media";
  if (!isMediaType && !(MEDIA_EXT.test(path) && ct.includes("octet-stream"))) return null;

  // 206 범위 응답은 Content-Range의 전체 크기로 판단함
  const range = header(responseHeaders, "content-range").match(/\/(\d+)$/);
  const size = range ? Number(range[1]) : Number(header(responseHeaders, "content-length") || 0);
  if (size && size < MIN_DIRECT_BYTES) return null;
  if (!size && type !== "media") return null;
  return "direct";
}

export function directSize(responseHeaders) {
  const range = header(responseHeaders, "content-range").match(/\/(\d+)$/);
  return range ? Number(range[1]) : Number(header(responseHeaders, "content-length") || 0);
}
