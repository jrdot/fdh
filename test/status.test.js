import { test } from "node:test";
import assert from "node:assert/strict";
import { badgeState } from "../src/lib/status.js";

const job = (status) => ({ status });
const det = (dup) => ({ dup: dup ? { label: "[중복]" } : null });

test("우선순위: 오류 > 다운 > 완료 > 검색 완료 > 중복 > 검색 중 > 검색 종료", () => {
  const all = { unseenError: true, jobs: [job("downloading")], detected: [det(false)], scanning: true, unseenComplete: true };
  assert.equal(badgeState(all).state, "error");
  assert.equal(badgeState({ ...all, unseenError: false }).state, "downloading");
  assert.equal(badgeState({ ...all, unseenError: false, jobs: [] }).state, "completed");
  assert.equal(badgeState({ ...all, unseenError: false, jobs: [], unseenComplete: false }).state, "found");
  assert.equal(badgeState({ detected: [det(true)], scanning: true }).state, "dup");
  assert.equal(badgeState({ scanning: true }).state, "scanning");
  assert.equal(badgeState({ unseenComplete: true }).state, "completed");
  assert.equal(badgeState({}).state, "none");
});

test("배지 숫자", () => {
  assert.equal(badgeState({ jobs: [job("queued"), job("downloading"), job("completed")] }).text, "2");
  assert.equal(badgeState({ detected: [det(false), det(true), det(false)] }).text, "2");
  assert.equal(badgeState({ detected: [det(true), det(true)] }).text, "2");
  assert.equal(badgeState({ unseenError: true }).text, "!");
});

test("검색 종료는 회색 아이콘, 배지 없음", () => {
  const s = badgeState({ detected: [] });
  assert.equal(s.grey, true);
  assert.equal(s.text, "");
});

test("설정에서 끈 상태는 건너뜀", () => {
  const s = { unseenError: true, jobs: [job("downloading")] };
  assert.equal(badgeState({ ...s, off: new Set(["error"]) }).state, "downloading");
  assert.equal(badgeState({ off: new Set(["none"]) }).state, "idle");
});
