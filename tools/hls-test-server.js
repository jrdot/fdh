// 수동 검증용 로컬 HLS 서버 (의존성 없음)
// AES-128 암호화 세그먼트, master/media playlist, Referer 검사, 일부 세그먼트 일시 오류를 흉내 냄
// 실행: node tools/hls-test-server.js  → http://localhost:8787/
import http from "node:http";
import crypto from "node:crypto";
import zlib from "node:zlib";
import fs from "node:fs";

const PORT = Number(process.env.PORT || 8787);
const SEGMENTS = 30;
const SEG_BYTES = 200 * 1024;
const KEY = crypto.randomBytes(16);
const FLAKY = new Set([3, 17]);
const hits = new Map();

// 세그먼트 평문은 결정적으로 생성해 결과 파일과 해시를 비교할 수 있게 함
const plain = Array.from({ length: SEGMENTS }, (_, i) => {
  const b = Buffer.alloc(SEG_BYTES);
  for (let k = 0; k < b.length; k++) b[k] = (i * 31 + k) & 0xff;
  return b;
});

function encrypt(i, seqBase) {
  const iv = Buffer.alloc(16);
  iv.writeUInt32BE(seqBase + i, 12);
  const c = crypto.createCipheriv("aes-128-cbc", KEY, iv);
  return Buffer.concat([c.update(plain[i]), c.final()]);
}

const SEQ = 100;
const expected = crypto.createHash("sha256").update(Buffer.concat(plain)).digest("hex");

const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
v360/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1280x720
v720/index.m3u8
`;

const media = () => [
  "#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:4", `#EXT-X-MEDIA-SEQUENCE:${SEQ}`,
  '#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"',
  ...plain.flatMap((_, i) => ["#EXTINF:4.0,", `seg${i}.ts`]),
  "#EXT-X-ENDLIST", "",
].join("\n");

const page = `<!doctype html><meta charset="utf-8"><title>TEST-001 테스트 영상</title>
<h1>FDH 테스트 페이지</h1>
<p>로드되면 master playlist를 요청함. FDH 팝업에서 감지 항목을 확인함</p>
<p>기대 sha256(복호화 결합 결과, 720p): <code>${expected}</code></p>
<p><a href="/direct.mp4">직접 파일(2MB) 링크</a> — 아래 video 태그가 요청함</p>
<meta property="og:image" content="/poster.png">
<video src="/direct.mp4" poster="/poster.png" controls width="320"></video>
<script>fetch("/hls/master.m3u8").then(r => r.text()).then(t => document.body.insertAdjacentHTML("beforeend", "<pre>" + t + "</pre>"));</script>`;

// 섬네일 검증용 포스터: 320×180 그라데이션 PNG를 직접 만듦(의존성 없음)
const POSTER = (() => {
  const W = 320, H = 180;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = 30 + (x * 200) / W; raw[o + 1] = 80 + (y * 120) / H; raw[o + 2] = 200;
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
})();

// REAL_TS=파일: 실제 H.264/AAC TS를 188바이트 패킷 경계로 잘라 /real/ 아래 HLS로 냄(형식 변환 검증용, 암호화 없음)
const REAL = process.env.REAL_TS ? fs.readFileSync(process.env.REAL_TS) : null;
const REAL_SEGS = (() => {
  if (!REAL) return [];
  const n = 6, per = Math.ceil(REAL.length / 188 / n) * 188;
  return Array.from({ length: n }, (_, i) => REAL.subarray(i * per, (i + 1) * per)).filter((b) => b.length);
})();
const realMedia = () => [
  "#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:4", "#EXT-X-MEDIA-SEQUENCE:0",
  ...REAL_SEGS.flatMap((_, i) => ["#EXTINF:2.0,", `seg${i}.ts`]),
  "#EXT-X-ENDLIST", "",
].join("\n");
const realPage = `<!doctype html><meta charset="utf-8"><title>TEST-003 실제 영상</title>
<script>fetch("/real/index.m3u8").then(r => r.text());</script>`;

http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const ref = req.headers.referer || "";
  console.log(req.method, p, "referer=" + (ref || "-"));

  // 사이트처럼 Referer가 없으면 세그먼트·키 요청을 거부함 (헤더 재현 검증)
  const needRef = p.startsWith("/hls/v720/seg") || p === "/key.bin";
  if (needRef && !ref.startsWith(`http://${req.headers.host}/`)) {
    res.writeHead(403); return res.end("no referer");
  }

  if (p === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(page); }
  if (p === "/hls/master.m3u8") { res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); return res.end(master); }
  if (/^\/hls\/v(360|720)\/index\.m3u8$/.test(p)) { res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); return res.end(media()); }
  if (p === "/key.bin") { res.writeHead(200, { "content-type": "application/octet-stream" }); return res.end(KEY); }
  const m = p.match(/^\/hls\/v(360|720)\/seg(\d+)\.ts$/);
  if (m) {
    const i = Number(m[2]);

    // 일부 세그먼트는 첫 요청에 503을 돌려 재시도 동작을 확인함
    const n = (hits.get(p) || 0) + 1;
    hits.set(p, n);
    if (FLAKY.has(i) && n === 1) { res.writeHead(503); return res.end(); }

    // SEG_DELAY_MS: 일시정지 검증용으로 세그먼트 응답을 늦춤
    const delay = Number(process.env.SEG_DELAY_MS) || 0;
    return void setTimeout(() => { res.writeHead(200, { "content-type": "video/mp2t" }); res.end(encrypt(i, SEQ)); }, delay);
  }
  if (REAL && p === "/real") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(realPage); }
  if (REAL && p === "/real/index.m3u8") { res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); return res.end(realMedia()); }
  const rm = REAL && p.match(/^\/real\/seg(\d+)\.ts$/);
  if (rm && REAL_SEGS[rm[1]]) { res.writeHead(200, { "content-type": "video/mp2t" }); return res.end(REAL_SEGS[rm[1]]); }
  if (p === "/poster.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(POSTER); }
  if (p === "/direct.mp4") {
    const body = Buffer.alloc(2 * 1024 * 1024, 7);
    res.writeHead(200, { "content-type": "video/mp4", "content-length": body.length, "accept-ranges": "none" });
    return res.end(body);
  }
  res.writeHead(404); res.end();
}).listen(PORT, () => {
  console.log(`http://localhost:${PORT}/  expected sha256(720p) = ${expected}`);
});
