import { test } from "node:test";
import assert from "node:assert/strict";
import { parseList } from "../src/lib/listimport.js";

test("no,filecode CSV (list.txt 형식)", () => {
  const r = parseList("no,filecode\r\n1,abc-001\r\n2,JUKF-099　\r\n", "list.txt");
  assert.deepEqual(r, [{ code: "ABC-001" }, { code: "JUKF-099" }]);
});

test("줄마다 파일명인 txt", () => {
  const r = parseList("FC2-PPV-1 제목.mp4\nXYZ-2\n", "a.txt");
  assert.deepEqual(r, [{ code: "FC2-PPV-1", filename: "FC2-PPV-1 제목.mp4" }, { code: "XYZ-2" }]);
});

test("json 배열·객체", () => {
  assert.deepEqual(parseList('["A-1 t.mp4"]', "a.json"), [{ code: "A-1", filename: "A-1 t.mp4" }]);
  assert.deepEqual(parseList('[{"filename":"B-2 t.ts"},{"code":"c-3"}]', "a.json"), [
    { code: "B-2", filename: "B-2 t.ts" },
    { code: "C-3" },
  ]);
});

test("xml", () => {
  const r = parseList("<list><file>A-1 제목.mp4</file><code>b-2</code></list>", "a.xml");
  assert.deepEqual(r, [{ code: "A-1", filename: "A-1 제목.mp4" }, { code: "B-2" }]);
});

test("csv 파일명 컬럼, 따옴표", () => {
  const r = parseList('id,filename\n1,"A-1 제목, 부제.mp4"\n', "a.csv");
  assert.deepEqual(r, [{ code: "A-1", filename: "A-1 제목, 부제.mp4" }]);
});
