import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyResponse } from "../src/lib/detect.js";
import { sanitize, withExt, joinDir } from "../src/lib/filename.js";

const h = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));

test("HLS: content-type·URL", () => {
  assert.equal(classifyResponse({ url: "https://a/x.m3u8?t=1", responseHeaders: [] }), "hls");
  assert.equal(classifyResponse({ url: "https://a/p", responseHeaders: h({ "Content-Type": "application/vnd.apple.mpegurl" }) }), "hls");
});

test("세그먼트·작은 파일 무시", () => {
  assert.equal(classifyResponse({ url: "https://a/s1.ts", responseHeaders: h({ "content-type": "video/mp2t" }) }), null);
  assert.equal(classifyResponse({ url: "https://a/v.mp4", responseHeaders: h({ "content-type": "video/mp4", "content-length": "1000" }) }), null);
});

test("직접 파일: 범위 응답 전체 크기", () => {
  const r = classifyResponse({
    url: "https://a/v.mp4", type: "media", statusCode: 206,
    responseHeaders: h({ "content-type": "video/mp4", "content-range": "bytes 0-1/90000000", "content-length": "2" }),
  });
  assert.equal(r, "direct");
});

test("파일명 정리", () => {
  assert.equal(sanitize('a/b:c*?"<>|'), "a_b_c______");
  assert.equal(sanitize("  ...  "), "video");
  assert.equal(sanitize("CON"), "video");
  assert.equal(withExt("X-1 제목", "mp4"), "X-1 제목.mp4");
  assert.equal(joinDir("FDH/../sub", "a.mp4"), "FDH/sub/a.mp4");
});
