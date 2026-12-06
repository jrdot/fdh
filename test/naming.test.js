import { test } from "node:test";
import assert from "node:assert/strict";
import { matchSite, resolve, buildName, toToml, fromToml } from "../src/lib/naming.js";

test("사이트 패턴", () => {
  assert.ok(matchSite("*.example-stream.tv", "https://www.example-stream.tv/watch/1"));
  assert.ok(matchSite("*.example-stream.tv", "https://example-stream.tv/"));
  assert.ok(!matchSite("*.example-stream.tv", "https://example-stream.tv.evil.com/"));
  assert.ok(matchSite("*", "https://a.b/"));
  assert.ok(matchSite("video-site.net/v/*", "https://video-site.net/v/vs001"));
  assert.ok(!matchSite("video-site.net/v/*", "https://video-site.net/live/1"));
  assert.ok(!matchSite("", "https://a.b/"));
});

test("규칙 선택: 위 규칙 우선, 빈 값은 기본값", () => {
  const s = { naming_template: "%title", naming_max_len: 64, naming_doc_first: false,
    naming_rules: [{ site: "*.a.com", template: "%selector %title", selector: ".code", max_len: 80, doc_first: true, replace: [] }, { site: "*", template: "", selector: "", max_len: null }] };
  const r = resolve(s, "https://x.a.com/1");
  assert.equal(r.template, "%selector %title");
  assert.equal(r.max_len, 80);
  assert.equal(r.doc_first, true);
  const d = resolve(s, "https://b.com/");
  assert.equal(d.template, "%title");
  assert.equal(d.max_len, 64);
  assert.equal(resolve({ ...s, naming_rules: [] }, "https://b.com/").rule, null);
});

test("이름 만들기: 변수·바꾸기·최대 길이", () => {
  const r = { template: "%selector %title", max_len: 64, doc_first: false, replace: [["\\s*\\[[^\\]]*\\]", ""], ["^([A-Z0-9]+-[A-Z]+)-0*(\\d+)", "$1-$2"]] };
  assert.equal(buildName(r, { doc: "문서", video: "기간 한정 공개 [HD]", hostname: "h", selector: "FC2-PPV-04845263" }), "FC2-PPV-4845263 기간 한정 공개");
  assert.equal(buildName({ ...r, doc_first: true, replace: [] }, { doc: "문서 제목", video: "영상", selector: "" }), "문서 제목");
  assert.equal(buildName({ template: "%title", max_len: 5, replace: [] }, { doc: "가나다라마바사" }), "가나다라마");
  assert.equal(buildName({ template: "%selector", max_len: 64, replace: [] }, { doc: "탭 제목", selector: "" }), "탭 제목");
  assert.equal(buildName({ template: "%hostname - %title", max_len: 64, replace: [["(", "x"]] }, { doc: "t", hostname: "a.com" }), "a.com - t");
});

test("TOML 왕복", () => {
  const s = { naming_template: "%title", naming_max_len: 70, naming_doc_first: true,
    naming_rules: [{ site: "*.a.com", template: "%selector \"%title\"", selector: "h1 .code", max_len: 80, doc_first: false, replace: [["\\s*\\[[^\\]]*\\]", ""], ["^(\\w+)-0*(\\d+)", "$1-$2"]] },
      { site: "*", template: "%hostname - %title", selector: "", max_len: null, doc_first: false, replace: [] }] };
  assert.deepEqual(fromToml(toToml(s)), s);
});

test("TOML 읽기: 주석·작은따옴표·여러 줄 배열·오류 줄 번호", () => {
  const t = `# 주석\n[naming]\ntemplate = '%title'  # 끝 주석\n\n[[rule]]\nsite = "*.b.com"\nreplace = [\n  ['\\d+', "N"],\n]\n`;
  const s = fromToml(t);
  assert.equal(s.naming_template, "%title");
  assert.deepEqual(s.naming_rules[0].replace, [["\\d+", "N"]]);
  assert.throws(() => fromToml("[naming]\ntemplate = \"x"), /2번째 줄/);
});
