import * as db from "../lib/db.js";
import { parseList } from "../lib/listimport.js";
import { icon } from "../ui/icons.js";
import { fmtTime, download, stamp, pad } from "./util.js";
import { shell, el, nf } from "./shell.js";

const $ = (id) => document.getElementById(id);
const PAGE = 50;
let rows = [];
let page = 0;
let sort = { key: "date", desc: true };
let kind = "";
const selected = new Set();

const csv = (lines) => "﻿" + lines.join("\r\n") + "\r\n";
const TPL_HEAD = "filecode,filename";
const TPL_SAMPLE = ["ABC-123,ABC-123 예시 영상.mp4", "XYZ-001,", "DEF-045,DEF-045 다른 예시.mp4"];

function filtered() {
  const q = $("q").value.trim().toUpperCase();
  const src = $("src").value;
  const days = Number($("period").value);
  const from = days ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() - (days - 1) * 86400000 : 0;
  const list = rows.filter((r) => (!src || r.source === src)
    && (!kind || !r.filename)
    && (!from || (r.added || 0) >= from)
    && (!q || r.code.includes(q) || (r.filename || "").toUpperCase().includes(q)));
  const dir = sort.desc ? -1 : 1;
  return list.sort((a, b) => (sort.key === "code" ? a.code.localeCompare(b.code) : (a.added || 0) - (b.added || 0)) * dir);
}

const mmdd = (ts) => { if (!ts) return ""; const d = new Date(ts); return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function render() {
  const list = filtered();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  page = Math.min(page, pages - 1);
  const slice = list.slice(page * PAGE, page * PAGE + PAGE);

  const out = slice.map((r) => {
    const tr = el("tr");
    if (selected.has(r.key)) tr.className = "sel";
    const chk = el("input", { type: "checkbox", checked: selected.has(r.key) });
    chk.onchange = () => { chk.checked ? selected.add(r.key) : selected.delete(r.key); tr.className = chk.checked ? "sel" : ""; updateButtons(); };
    const del = el("button", { className: "ib", title: "삭제" }, icon("trash", 16));
    del.onclick = async () => {
      if (!confirm(`${r.code} 항목을 삭제함?`)) return;
      await db.delMany("files", [r.key]);
      selected.delete(r.key);
      load();
    };
    const up = r.source !== "download";
    tr.append(
      el("td", {}, chk),
      el("td", { className: "b", textContent: r.code }),
      r.filename ? el("td", { textContent: r.filename }) : el("td", { className: "muted", textContent: "(코드만 등록)" }),
      el("td", {}, el("span", { className: up ? "chip" : "chip info", textContent: up ? "업로드" : "다운로드" })),
      el("td", { className: "dim", textContent: mmdd(r.added), title: fmtTime(r.added) }),
      el("td", {}, del),
    );
    return tr;
  });
  if (!slice.length) out.push(el("tr", {}, el("td", { colSpan: 6, className: "muted", textContent: rows.length ? "조건에 맞는 항목 없음" : "등록된 항목 없음. 목록 파일을 업로드하거나 영상을 받으면 쌓임" })));
  $("body").replaceChildren(...out);

  $("chkall").checked = slice.length > 0 && slice.every((r) => selected.has(r.key));
  const up = rows.filter((r) => r.source !== "download").length;
  $("summary").textContent = `${nf(rows.length)}건 · 업로드 ${nf(up)} · 다운로드 ${nf(rows.length - up)}`;
  $("count").textContent = list.length ? `${nf(page * PAGE + 1)}–${nf(page * PAGE + slice.length)} / ${nf(list.length)}건` : `0 / ${nf(rows.length)}건`;
  $("sortCode").textContent = "영상코드" + (sort.key === "code" ? (sort.desc ? " ↓" : " ↑") : "");
  $("sortDate").textContent = "받은 날짜" + (sort.key === "date" ? (sort.desc ? " ↓" : " ↑") : "");
  renderPager(pages);
  updateButtons();
}

// 쪽 번호: 처음·끝과 현재 주변만 보임
function renderPager(pages) {
  const box = $("pager");
  if (pages <= 1) return box.replaceChildren();
  const btn = (label, p, on) => { const b = el("button", { textContent: label, className: on ? "on" : "" }); b.onclick = () => { page = p; render(); scrollTo(0, 0); }; return b; };
  const items = [];
  if (page > 0) items.push(btn("‹", page - 1));
  let last = -1;
  for (let i = 0; i < pages; i++) {
    if (i === 0 || i === pages - 1 || Math.abs(i - page) <= 2) {
      if (last >= 0 && i - last > 1) items.push(el("span", { textContent: "…" }));
      items.push(btn(String(i + 1), i, i === page));
      last = i;
    }
  }
  if (page < pages - 1) items.push(btn("›", page + 1));
  box.replaceChildren(...items);
}

function updateButtons() {
  $("selCount").textContent = `${nf(selected.size)}건 선택`;
  $("delsel").disabled = !selected.size;
  $("delsel").replaceChildren(icon("trash", 16), "선택 삭제");
}

function notice(t) {
  $("msg").hidden = false;
  $("msg").querySelector("span").textContent = t;
}

async function load() {
  rows = await db.all("files");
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
  notice(`병합 결과: ${files.length}개 파일에서 ${nf(parsed)}건 읽음 · ${nf(added)}건 추가 · ${nf(parsed - added)}건 이미 있음`);
  load();
};

$("tplBlank").onclick = () => download("fdh_filelist_blank.csv", csv([TPL_HEAD]), "text/csv");
$("tplSample").onclick = () => download("fdh_filelist_sample.csv", csv([TPL_HEAD, ...TPL_SAMPLE]), "text/csv");

$("export").onclick = () => {
  const lines = rows.map((r) => r.filename || r.code);
  download(`list_${stamp()}.txt`, csv(lines), "text/plain");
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
  const list = filtered().slice(page * PAGE, page * PAGE + PAGE);
  for (const r of list) $("chkall").checked ? selected.add(r.key) : selected.delete(r.key);
  render();
};

const setSort = (key) => { sort = sort.key === key ? { key, desc: !sort.desc } : { key, desc: key === "date" }; render(); };
$("sortCode").onclick = () => setSort("code");
$("sortDate").onclick = () => setSort("date");
for (const b of $("kind").querySelectorAll("button")) {
  b.onclick = () => {
    kind = b.dataset.v;
    for (const x of $("kind").querySelectorAll("button")) x.classList.toggle("on", x === b);
    page = 0;
    render();
  };
}
$("q").oninput = () => { page = 0; render(); };
for (const id of ["src", "period"]) $(id).onchange = () => { page = 0; render(); };
$("upload").append(icon("folder", 16), "업로드");
$("export").append(icon("download", 16), "list.txt 내보내기");
$("msg").querySelector("button").append(icon("x", 16));
$("msg").querySelector("button").onclick = () => { $("msg").hidden = true; };

await shell("files");
load();
