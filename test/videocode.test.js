import { test } from "node:test";
import assert from "node:assert/strict";
import { extractCode, normCode, classify } from "../src/lib/videocode.js";

test("첫 공백 전까지가 영상코드", () => {
  assert.equal(extractCode("FC2-PPV-4845263 기간 한정.mp4"), "FC2-PPV-4845263");
});

test("전각 공백도 구분자", () => {
  assert.equal(extractCode("JUKF-099　제목"), "JUKF-099");
  assert.equal(extractCode("JUKF-099　"), "JUKF-099");
});

test("공백 없는 파일명은 확장자 제외", () => {
  assert.equal(extractCode("ABC-123.mp4"), "ABC-123");
  assert.equal(extractCode("ABC-123"), "ABC-123");
});

test("대소문자 무시 정규화", () => {
  assert.equal(normCode(" abc-123 "), "ABC-123");
});

test("중복·유사·등록 판정", () => {
  assert.equal(classify("A-1 제목.mp4", { code: "A-1", filename: "A-1 제목.ts" }), "dup");
  assert.equal(classify("A-1 제목.mp4", { code: "A-1", filename: "A-1 다른.mp4" }), "similar");
  assert.equal(classify("A-1 제목.mp4", { code: "A-1" }), "registered");
  assert.equal(classify("A-1 제목.mp4", null), null);
});
