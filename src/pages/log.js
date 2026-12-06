import * as db from "../lib/db.js";
import { icon } from "../ui/icons.js";
import { fmtTime, fmtBytes, fmtDur, download, stamp, send, pad } from "./util.js";
import { shell, el, nf } from "./shell.js";

const $ = (id) => document.getElementById(id);

// 수집 가능한 컬럼을 모두 두고, 기본은 시안의 컬럼만 보임. 나머지는 컬럼 메뉴나 행 상세에서 봄
const COLS = {
  jobs: ["updated", "status", "filename", "video_code", "site", "quality", "progress", "segments_total", "segments_done", "segments_skipped",
    "bytes", "duration_s", "duration_total_s", "reason", "error", "page_title", "page_url", "media_url", "master_url",
    "width", "height", "bandwidth", "codecs", "kind", "saved_name", "download_id", "tab_id", "incognito", "created", "started", "ended", "id"],
  events: ["ts", "event", "filename", "video_code", "site", "quality", "status", "segments_total", "segments_done", "segments_skipped",
    "bytes", "duration_s", "duration_total_s", "reason", "error", "page_title", "page_url", "media_url", "master_url",
    "width", "height", "bandwidth", "codecs", "kind", "download_id", "tab_id", "incognito", "job_id", "seq"],
};
const SHOWN = {
  jobs: ["updated", "status", "filename", "video_code", "site", "quality", "progress", "bytes", "reason"],
  events: ["ts", "event", "filename", "video_code", "site", "quality", "bytes", "reason"],
};
const NAMES = {
  updated: "받은날", ts: "시각", status: "상태", event: "이벤트", filename: "파일명", video_code: "영상코드", site: "사이트", quality: "화질",
  progress: "진행", segments_total: "세그먼트", segments_done: "완료 세그", segments_skipped: "건너뜀", bytes: "크기", duration_s: "받은 길이",
  duration_total_s: "전체 길이", reason: "종료 사유", error: "오류", page_title: "페이지 제목", page_url: "페이지 URL", media_url: "미디어 URL",
  master_url: "master URL", width: "가로", height: "세로", bandwidth: "bitrate", codecs: "codecs", kind: "종류", saved_name: "저장 경로",
  download_id: "download id", tab_id: "tab", incognito: "시크릿", created: "생성", started: "시작", ended: "종료", id: "job id", job_id: "job id", seq: "seq",
};
const WIDTH = { updated: 110, ts: 110, status: 84, event: 84, filename: 220, video_code: 130, site: 140, quality: 56, progress: 130, bytes: 80, reason: 150 };
const STATUS_KO = {
  queued: "대기", downloading: "받는 중", finalizing: "마무리", completed: "완료", failed: "실패", incomplete: "미완료",
  cancelled: "취소", interrupted: "중단", blocked: "차단", started: "시작", resumed: "이어 받기", restarted: "다시 받기",
};
const UNFINISHED = new Set(["failed", "incomplete", "cancelled", "interrupted"]);
const ACTIVE = new Set(["queued", "downloading", "finalizing"]);
const PAUSED = new Set(["incomplete", "interrupted"]);
const TIME_COLS = new Set(["updated", "ts", "created", "started", "ended"]);
const HIDE_KEY = "log_hidden_cols_v2";

let data = { jobs: [], events: [] };
let hidden = null;
let view = "jobs";
let desc = true;
let open = null;
const selected = new Set();

const stateOf = (r) => (view === "jobs" ? r.status : r.event);
const keyOf = (r) => (view === "jobs" ? r.id : `${r.job_id}|${r.seq}`);
const tcol = () => (view === "jobs" ? "updated" : "ts");
const visible = () => COLS[view].filter((c) => !hidden[view].includes(c));

function shortTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 상태 뱃지: 흰 바탕에 상태별 테두리 색
function stateBadge(v) {
  return el("span", { className: `st ${v || ""}`, textContent: STATUS_KO[v] || v || "" });
}

function text(r, c) {
  const v = r[c];
  if (TIME_COLS.has(c)) return fmtTime(v);
  if (c === "bytes") return fmtBytes(v);
  if (c === "duration_s" || c === "duration_total_s") return fmtDur(v);
  if (c === "status" || c === "event") return STATUS_KO[v] ? `${STATUS_KO[v]} (${v})` : v ?? "";
  if (c === "progress") return r.progress ? `${r.progress.percent.toFixed(1)}%` : "";
  if (typeof v === "boolean") return v ? "Y" : "";
  return v ?? "";
}

function cell(r, c) {
  const td = el("td");
  const v = r[c];
  if (c === "updated" || c === "ts") { td.className = "dim"; td.textContent = shortTime(v); td.title = fmtTime(v); }
  else if (c === "status" || c === "event") td.append(stateBadge(v));
  else if (c === "filename") {
    td.className = "name";
    const pct = r.progress?.percent;
    if (view === "jobs" && pct > 0 && pct < 100 && (ACTIVE.has(r.status) || PAUSED.has(r.status))) {
      td.append(el("span", { className: `prog${PAUSED.has(r.status) ? " pause" : ""}`, style: `width:calc((100% - 12px) * ${pct / 100})` }));
    }
    td.append(el("span", { className: "b", textContent: v ?? "" }));
  } else if (c === "progress") {
    const raw = r.progress?.percent ?? (r.status === "completed" ? 100 : null);
    if (raw != null) {
      const pct = Math.max(0, Math.min(100, raw));
      td.append(el("span", { className: "mini" }, el("i", {}, el("b", { style: `width:${pct}%` })), `${pct.toFixed(0)}%`));
    }
  } else {
    td.textContent = text(r, c);
    if (c === "site") td.className = "dim";
    if (c === "video_code") td.className = "code";
    if (c === "reason" || c === "error") td.className = UNFINISHED.has(r.status) || r.status === "blocked" ? "err" : "dim";
  }
  return td;
}

function filtered() {
  const from = $("from").value ? new Date($("from").value + "T00:00:00").getTime() : 0;
  const to = $("to").value ? new Date($("to").value + "T23:59:59.999").getTime() : Infinity;
  const st = $("status").value;
  const site = $("site").value;
  const q = $("q").value.trim().toLowerCase();
  const t = tcol();
  const list = data[view].filter((r) => {
    const ts = r[t] || 0;
    if (ts < from || ts > to) return false;
    if (st === "__unfinished" ? !UNFINISHED.has(r.status) : st && stateOf(r) !== st) return false;
    if (site && r.site !== site) return false;
    if (q && !COLS[view].some((c) => String(r[c] ?? "").toLowerCase().includes(q))) return false;
    return true;
  });
  return list.sort((a, b) => (desc ? (b[t] || 0) - (a[t] || 0) : (a[t] || 0) - (b[t] || 0)));
}

function render() {
  const cols = visible();
  const list = filtered();

  const all = el("input", { type: "checkbox" });
  all.checked = list.length > 0 && list.every((r) => selected.has(keyOf(r)));
  all.onchange = () => { for (const r of list) all.checked ? selected.add(keyOf(r)) : selected.delete(keyOf(r)); render(); };
  const ths = [el("th", {}, all)];
  for (const c of cols) {
    const th = el("th", { textContent: NAMES[c] || c });
    if (WIDTH[c]) th.style.width = WIDTH[c] + "px";
    if (c === tcol()) { th.className = "sort"; th.textContent += desc ? " ↓" : " ↑"; th.onclick = () => { desc = !desc; render(); }; }
    ths.push(th);
  }
  $("head").replaceChildren(...ths);

  const rows = [];
  for (const r of list) {
    const k = keyOf(r);
    const tr = el("tr", { className: "click" });
    if (selected.has(k)) tr.classList.add("sel");
    if (r.status === "cancelled") tr.classList.add("cancel");
    const chk = el("input", { type: "checkbox", checked: selected.has(k) });
    chk.onclick = (e) => e.stopPropagation();
    chk.onchange = () => { chk.checked ? selected.add(k) : selected.delete(k); tr.classList.toggle("sel", chk.checked); updateButtons(); };
    tr.append(el("td", {}, chk), ...cols.map((c) => cell(r, c)));
    tr.onclick = () => { open = open === k ? null : k; render(); };
    rows.push(tr);
    if (open === k) rows.push(detail(r, cols.length + 1));
  }
  if (!list.length) rows.push(el("tr", {}, el("td", { colSpan: cols.length + 1, className: "muted", textContent: "표시할 기록 없음" })));
  $("body").replaceChildren(...rows);

  const jobs = data.jobs;
  $("summary").textContent = `작업 ${nf(jobs.length)}건 · 미완료 ${nf(jobs.filter((j) => UNFINISHED.has(j.status)).length)}건`;
  $("count").textContent = `${nf(list.length)}건 표시`;
  $("range").textContent = list.length ? `1–${nf(list.length)} / ${nf(data[view].length)}건` : `0 / ${nf(data[view].length)}건`;
  $("colbtn").textContent = `컬럼 ${cols.length}/${COLS[view].length}`;
  updateButtons();
}

// 행 상세: 모든 컬럼 값을 보여 줌
function detail(r, span) {
  const dl = el("dl", { className: "kv" });
  for (const c of COLS[view]) {
    const t = text(r, c);
    if (t === "" || t == null) continue;
    dl.append(el("dt", { textContent: NAMES[c] || c }), el("dd", { textContent: t }));
  }
  return el("tr", { className: "detail" }, el("td", { colSpan: span }, dl));
}

// 이벤트 보기에서 고른 행은 해당 job으로 바꿔 실행함
function selectedJobIds() {
  if (view === "jobs") return [...selected];
  return [...new Set([...selected].map((k) => k.split("|")[0]).filter((x) => x && x !== "null"))];
}

function updateButtons() {
  const ids = selectedJobIds();
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const can = ids.filter((id) => UNFINISHED.has(jobs.get(id)?.status));
  const canRe = ids.filter((id) => jobs.has(id) && !ACTIVE.has(jobs.get(id).status));
  $("selCount").textContent = `${nf(selected.size)}건 선택`;
  $("resume").disabled = !can.length;
  $("resume").replaceChildren(icon("download", 16), can.length ? `이어 받기(${can.length})` : "이어 받기");
  $("restart").disabled = !canRe.length;
  $("restart").replaceChildren(icon("refresh", 16), canRe.length ? `다시 받기(${canRe.length})` : "다시 받기");
}

function fillSelect(id, values, label, keep = []) {
  const sel = $(id);
  const cur = sel.value;
  sel.replaceChildren(...[["", label], ...keep, ...values.map((v) => [v, STATUS_KO[v] || v])].map(([v, t]) => el("option", { value: v, textContent: t })));
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
}

function buildColsMenu() {
  const box = $("cols");
  const items = COLS[view].map((c) => {
    const chk = el("input", { type: "checkbox", checked: !hidden[view].includes(c) });
    chk.onchange = async () => {
      hidden[view] = chk.checked ? hidden[view].filter((x) => x !== c) : [...hidden[view], c];
      await chrome.storage.local.set({ [HIDE_KEY]: hidden });
      render();
    };
    return el("label", {}, chk, NAMES[c] || c);
  });
  const reset = el("button", { className: "btn", textContent: "기본 컬럼으로" });
  reset.onclick = async () => { hidden[view] = defaultHidden(view); await chrome.storage.local.set({ [HIDE_KEY]: hidden }); buildColsMenu(); render(); };
  box.replaceChildren(el("b", { textContent: "보일 컬럼" }), ...items, el("small", {}, reset));
}

const defaultHidden = (v) => COLS[v].filter((c) => !SHOWN[v].includes(c));

async function load() {
  const [{ jobs }, events] = await Promise.all([send({ type: "jobs" }), db.all("log")]);
  data = { jobs: jobs || [], events: events.sort((a, b) => b.seq - a.seq) };
  const rows = data[view];
  fillSelect("status", [...new Set(rows.map(stateOf))].filter(Boolean).sort(), "전체 상태", [["__unfinished", "미완료 전체"]]);
  fillSelect("site", [...new Set(rows.map((r) => r.site))].filter(Boolean).sort(), "전체 사이트");
  render();
}

function exportRows(kind) {
  const cols = visible();
  const list = filtered().map((r) => Object.fromEntries(cols.map((c) => [c, c === "progress" ? r.progress?.percent ?? "" : r[c] ?? ""])));
  const name = `fdh_${view}_${stamp()}`;
  if (kind === "json") return download(`${name}.json`, JSON.stringify(list, null, 2), "application/json");
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  download(`${name}.csv`, "﻿" + [cols.join(","), ...list.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n"), "text/csv");
}

function notice(t) {
  $("msg").hidden = false;
  $("msg").querySelector("span").textContent = t;
}

$("resume").onclick = async () => {
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const ids = selectedJobIds().filter((id) => UNFINISHED.has(jobs.get(id)?.status));
  const r = await send({ type: "resume", ids });
  notice(`이어 받기 ${r.resumed?.length ?? 0}건` + (r.blocked?.length ? `, 차단 ${r.blocked.length}건(${r.blocked.map((b) => `${b.label} ${b.code}`).join(", ")})` : ""));
  selected.clear();
  load();
};

$("restart").onclick = async () => {
  const ids = selectedJobIds();
  if (!confirm(`${ids.length}건을 처음부터 다시 받음? 받아 둔 세그먼트는 삭제됨`)) return;
  const r = await send({ type: "restart", ids });
  notice(`다시 받기 ${r.restarted?.length ?? 0}건` + (r.blocked?.length ? `, 차단 ${r.blocked.length}건` : ""));
  selected.clear();
  load();
};

$("clear").onclick = async () => {
  if (!confirm("이벤트 로그와 끝난 작업 기록을 삭제함? 이어 받기 대상도 사라짐")) return;
  await db.clear("log");
  for (const j of data.jobs) {
    if (ACTIVE.has(j.status)) continue;
    await db.del("jobs", j.id);
    await db.delByIndex("segments", "job_id", j.id);
    await removeOpfs(j.id);
  }
  selected.clear();
  load();
};

// 받아 둔 세그먼트 임시 파일 삭제
async function removeOpfs(id) {
  try {
    const root = await navigator.storage.getDirectory();
    const jobs = await root.getDirectoryHandle("jobs", { create: true });
    await jobs.removeEntry(id, { recursive: true });
  } catch {}
}

$("clear").append(icon("trash", 16), "로그 삭제");
$("msg").querySelector("button").append(icon("x", 16));
$("msg").querySelector("button").onclick = () => { $("msg").hidden = true; };
$("csv").onclick = () => exportRows("csv");
$("json").onclick = () => exportRows("json");
$("colbtn").onclick = (e) => {
  e.stopPropagation();
  const box = $("cols");
  if (box.hidden) { buildColsMenu(); box.style.right = "0"; box.style.top = "36px"; }
  box.hidden = !box.hidden;
};
$("cols").onclick = (e) => e.stopPropagation();
document.addEventListener("click", () => { $("cols").hidden = true; });
for (const b of $("view").querySelectorAll("button")) {
  b.onclick = () => {
    if (view === b.dataset.v) return;
    view = b.dataset.v;
    for (const x of $("view").querySelectorAll("button")) x.classList.toggle("on", x === b);
    selected.clear();
    open = null;
    $("cols").hidden = true;
    load();
  };
}
for (const id of ["from", "to", "status", "site"]) $(id).onchange = render;
$("q").oninput = render;

await shell("log");
$("cols").parentElement.style.position = "relative";
const { [HIDE_KEY]: h } = await chrome.storage.local.get(HIDE_KEY);
hidden = { jobs: h?.jobs ?? defaultHidden("jobs"), events: h?.events ?? defaultHidden("events") };
load();

// 진행 중 작업이 있으면 주기적으로 갱신함
setInterval(() => {
  if (data.jobs.some((j) => ACTIVE.has(j.status))) load();
}, 2000);
