import * as db from "../lib/db.js";
import { parseList } from "../lib/listimport.js";
import { fmtTime, download, stamp } from "./util.js";

const $ = (id) => document.getElementById(id);
const PAGE = 500;
let rows = [];
let shown = PAGE;
const selected = new Set();

function filtered() {
  const q = $("q").value.trim().toUpperCase();
  const src = $("src").value;
  return rows.filter((r) => (!src || r.source === src) && (!q || r.code.includes(q) || (r.filename || "").toUpperCase().includes(q)));
}

function render() {
  const list = filtered();
  const body = $("body");
  body.textContent = "";
  for (const r of list.slice(0, shown)) {
    const tr = document.createElement("tr");
    if (selected.has(r.key)) tr.className = "sel";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = selected.has(r.key);
    chk.onchange = () => { chk.checked ? selected.add(r.key) : selected.delete(r.key); tr.className = chk.checked ? "sel" : ""; updateButtons(); };
    const cells = [chk, r.code, r.filename || "", r.source === "download" ? "다운로드" : "업로드", fmtTime(r.added)];
    for (const c of cells) {
      const td = document.createElement("td");
      if (c instanceof Node) td.appendChild(c); else td.textContent = c;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  $("more").textContent = list.length > shown ? `${shown} / ${list.length}건 표시 중 — 스크롤하면 더 보임` : "";
  $("count").textContent = `${list.length} / ${rows.length}건`;
  updateButtons();
}

function updateButtons() {
  $("delsel").disabled = !selected.size;
  $("delsel").textContent = selected.size ? `선택 삭제(${selected.size})` : "선택 삭제";
}

async function load() {
  rows = (await db.all("files")).sort((a, b) => b.added - a.added || a.code.localeCompare(b.code));
  render();
}

// 업로드: 데이터만 병합하고 원본 파일은 보관하지 않음
$("upload").onclick = () => $("file").click();
$("file").onchange = async () => {
  const files = [...$("file").files];
  $("file").value = "";
  let parsed = 0;
  let added = 0;
  const existing = new Set(rows.map((r) => r.key));
  const now = Date.now();
  for (const f of files) {
    const entries = parseList(await f.text(), f.name);
    parsed += entries.length;
    const fresh = entries
      .map((e) => ({ key: db.fileKey(e.code, e.filename), code: e.code, filename: e.filename || "", source: "upload", added: now }))
      .filter((e) => !existing.has(e.key) && existing.add(e.key));
    await db.putMany("files", fresh);
    added += fresh.length;
  }
  $("msg").textContent = `${files.length}개 파일에서 ${parsed}건 읽음, ${added}건 추가, ${parsed - added}건 이미 있음`;
  load();
};

$("export").onclick = () => {
  const lines = rows.map((r) => r.filename || r.code);
  download(`list_${stamp()}.txt`, "﻿" + lines.join("\r\n") + "\r\n", "text/plain");
};

$("delsel").onclick = async () => {
  if (!confirm(`${selected.size}건을 삭제함?`)) return;
  await db.delMany("files", [...selected]);
  selected.clear();
  load();
};

$("delall").onclick = async () => {
  if (!confirm(`파일목록 ${rows.length}건을 모두 삭제함? 되돌릴 수 없음`)) return;
  await db.clear("files");
  selected.clear();
  load();
};

$("chkall").onchange = () => {
  const list = filtered().slice(0, shown);
  for (const r of list) $("chkall").checked ? selected.add(r.key) : selected.delete(r.key);
  render();
};

$("q").oninput = () => { shown = PAGE; render(); };
$("src").onchange = () => { shown = PAGE; render(); };
window.addEventListener("scroll", () => {
  if (innerHeight + scrollY > document.body.scrollHeight - 200 && shown < filtered().length) { shown += PAGE; render(); }
});
load();
