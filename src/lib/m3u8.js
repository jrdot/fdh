// HLS playlist 파서. 1차 기능에 필요한 태그만 처리함

function parseAttrs(s) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(s))) {
    let v = m[2];
    if (v.startsWith('"')) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const abs = (u, base) => new URL(u, base).href;

export function isMaster(text) {
  return /#EXT-X-STREAM-INF/.test(text);
}

// 반환: [{ url, bandwidth, width, height, codecs, name }] 해상도 → bitrate 내림차순
export function parseMaster(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("#EXT-X-STREAM-INF:")) continue;
    const a = parseAttrs(lines[i].slice(18));
    let j = i + 1;
    while (j < lines.length && (!lines[j] || lines[j].startsWith("#"))) j++;
    if (j >= lines.length) break;
    const [w, h] = (a.RESOLUTION || "").split("x").map(Number);
    out.push({
      url: abs(lines[j], baseUrl),
      bandwidth: Number(a["AVERAGE-BANDWIDTH"] || a.BANDWIDTH || 0),
      width: w || 0,
      height: h || 0,
      codecs: a.CODECS || "",
      name: a.NAME || "",
    });
    i = j;
  }

  // 같은 URL이 여러 번 나오면 하나만 남김
  const seen = new Set();
  return out
    .filter((v) => (seen.has(v.url) ? false : seen.add(v.url)))
    .sort((x, y) => y.height - x.height || y.bandwidth - x.bandwidth);
}

// 선호 높이 이하에서 가장 높은 화질, 없으면 가장 낮은 화질 (VDH 동작 분석 참고: preferred_quality)
export function pickVariant(variants, preferredHeight = 1080) {
  if (!variants.length) return null;
  return variants.find((v) => v.height && v.height <= preferredHeight) ?? variants[variants.length - 1];
}

// 반환: { segments:[{url,duration,seq,key,map}], targetDuration, duration, live, mediaSequence, fmp4, encryption }
// encryption: 첫 암호화 구간의 METHOD(예: AES-128), 없으면 빈 문자열
export function parseMedia(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let seq = 0;
  let mediaSequence = 0;
  let targetDuration = 0;
  let key = null;
  let map = null;
  let dur = 0;
  let byterange = null;
  let lastEnd = 0;
  let ended = false;
  const segments = [];

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) { mediaSequence = seq = Number(line.slice(22)) || 0; }
    else if (line.startsWith("#EXT-X-TARGETDURATION:")) targetDuration = Number(line.slice(22)) || 0;
    else if (line.startsWith("#EXTINF:")) dur = parseFloat(line.slice(8)) || 0;
    else if (line.startsWith("#EXT-X-ENDLIST")) ended = true;
    else if (line.startsWith("#EXT-X-KEY:")) {
      const a = parseAttrs(line.slice(11));
      if (!a.METHOD || a.METHOD === "NONE") key = null;
      else key = { method: a.METHOD, uri: a.URI ? abs(a.URI, baseUrl) : null, iv: a.IV || null };
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const a = parseAttrs(line.slice(11));
      map = { uri: abs(a.URI, baseUrl), byterange: a.BYTERANGE ? parseRange(a.BYTERANGE, 0) : null };
    } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
      byterange = parseRange(line.slice(17), lastEnd);
    } else if (!line.startsWith("#")) {
      const s = { url: abs(line, baseUrl), duration: dur, seq, key, map };
      if (byterange) { s.byterange = byterange; lastEnd = byterange.offset + byterange.length; }
      segments.push(s);
      seq++;
      dur = 0;
      byterange = null;
    }
  }

  const duration = segments.reduce((t, s) => t + s.duration, 0);
  const fmp4 = segments.some((s) => s.map) || segments.some((s) => /\.(m4s|mp4|m4v|m4a)(\?|$)/i.test(s.url));
  const encryption = segments.find((s) => s.key)?.key.method ?? "";
  return { segments, targetDuration, duration, live: !ended, mediaSequence, fmp4, encryption };
}

function parseRange(s, prevEnd) {
  const [len, off] = s.split("@");
  return { length: Number(len), offset: off !== undefined ? Number(off) : prevEnd };
}

// IV가 없으면 sequence 번호를 16바이트 big-endian으로 씀 (HLS 규격)
export function ivFor(key, seq) {
  const iv = new Uint8Array(16);
  if (key.iv) {
    const hex = key.iv.replace(/^0x/i, "").padStart(32, "0");
    for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16);
  } else {
    let n = BigInt(seq);
    for (let i = 15; i >= 0 && n > 0n; i--) { iv[i] = Number(n & 0xffn); n >>= 8n; }
  }
  return iv;
}
