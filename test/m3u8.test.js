import { test } from "node:test";
import assert from "node:assert/strict";
import { isMaster, parseMaster, pickVariant, parseMedia, ivFor } from "../src/lib/m3u8.js";

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
360/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160
2160/index.m3u8
`;

test("master 파싱·정렬·선택", () => {
  assert.ok(isMaster(MASTER));
  const v = parseMaster(MASTER, "https://h.test/v/master.m3u8");
  assert.deepEqual(v.map((x) => x.height), [2160, 1080, 360]);
  assert.equal(v[1].url, "https://h.test/v/1080/index.m3u8");
  assert.equal(v[1].codecs, "avc1.640028,mp4a.40.2");
  assert.equal(pickVariant(v, 1080).height, 1080);
  assert.equal(pickVariant(v, 240).height, 360);
});

const MEDIA = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
#EXTINF:10.0,
s0.ts
#EXTINF:4.5,
https://cdn.test/s1.ts
#EXT-X-KEY:METHOD=NONE
#EXTINF:3,
s2.ts
#EXT-X-ENDLIST
`;

test("media 파싱: seq, key, 절대 URL, 길이", () => {
  const m = parseMedia(MEDIA, "https://h.test/v/1080/index.m3u8");
  assert.equal(m.segments.length, 3);
  assert.equal(m.segments[0].seq, 7);
  assert.equal(m.segments[0].key.uri, "https://h.test/v/1080/key.bin");
  assert.equal(m.segments[1].url, "https://cdn.test/s1.ts");
  assert.equal(m.segments[2].key, null);
  assert.equal(m.duration, 17.5);
  assert.equal(m.live, false);
  assert.equal(m.fmp4, false);
  assert.equal(m.encryption, "AES-128");
});

test("fMP4 감지", () => {
  const m = parseMedia(`#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\na.m4s\n#EXT-X-ENDLIST`, "https://h.test/x/p.m3u8");
  assert.equal(m.fmp4, true);
  assert.equal(m.segments[0].map.uri, "https://h.test/x/init.mp4");
});

test("IV: 명시값과 sequence 기반", () => {
  assert.equal(ivFor({ iv: "0x0102" }, 0)[15], 2);
  assert.equal(ivFor({ iv: "0x0102" }, 0)[14], 1);
  const iv = ivFor({}, 258);
  assert.equal(iv[15], 2);
  assert.equal(iv[14], 1);
});
