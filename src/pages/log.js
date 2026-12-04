import * as db from "../lib/db.js";
import { fmtTime, fmtBytes, fmtDur, download, stamp, send } from "./util.js";

const $ = (id) => document.getElementById(id);

// 수집 가능한 컬럼을 모두 두고 불필요한 것은 사용자가 숨김
const COLS = {
  jobs: ["updated", "status", "filename", "video_code", "site", "quality", "progress", "segments_total", "segments_done", "segments_skipped",
    "bytes", "duration_s", "duration_total_s", "reason", "error", "page_title", "page_url", "media_url", "master_url",
    "width", "height", "bandwidth", "codecs", "kind", "saved_name", "download_id", "tab_id", "incognito", "created", "started", "ended", "id"],
  events: ["ts", "event", "filename", "video_code", "site", "quality", "status", "segments_total", "segments_done", "segments_skipped",
    "bytes", "duration_s", "duration_total_s", "reason", "error", "page_title", "page_url", "media_url", "master_url",
    "width", "height", "bandwidth", "codecs", "kind", "download_id", "tab_id", "incognito", "job_id", "seq"],
};
const NAMES = {
  updated: "갱신", ts: "시각", status: "상태", event: "이벤트", filename: "파일명", video_code: "영상코드", site: "사이트", quality: "화질",
  progress: "진행", segments_total: "세그먼트", segments_done: "완료 세그", segments_skipped: "건너뜀", bytes: "크기", duration_s: "받은 길이",
  duration_total_s: "전체 길이", reason: "종료 사유", error: "오류", page_title: "페이지 제목", page_url: "페이지 URL", media_url: "미디어 URL",
  master_url: "master URL", width: "가로", height: "세로", bandwidth: "bitrate", codecs: "codecs", kind: "종류", saved_name: "저장 경로",
  download_id: "download id", tab_id: "tab", incognito: "시크릿", created: "생성", started: "시작", ended: "종료", id: "job id", job_id: "job id", seq: "seq",
};
const STATUS_KO = {
  queued: "대기", downloading: "받는 중", finalizing: "마무리", completed: "완료", failed: "실패", incomplete: "미완료",
  cancelled: "취소", interrupted: "중단", blocked: "차단", started: "시작", resumed: "이어 받기", restarted: "다시 받기",
};
const UNFINISHED = new Set(["failed", "incomplete", "cancelled", "interrupted"]);
const TIME_COLS = new Set(["updated", "ts", "created", "started", "ended"]);

let data = { jobs: [], events: [] };
let hidden = { jobs: [], events: [] };
const selected = new Set();

const view = () => $("view").value;
const stateOf = (r) => (view() === "jobs" ? r.status : r.event);

function cell(r, c) {
  const v = r[c];
  if (TIME_COLS.has(c)) return fmtTime(v);
  if (c === "bytes") return fmtBytes(v);
  if (c === "duration_s" || c === "duration_total_s") return fmtDur(v);
  if (c === "status" || c === "event") return STATUS_KO[v] ? `${STATUS_KO[v]} (${v})` : v ?? "";
  if (c === "progress") return r.progress ? `${r.progress.percent.toFixed(1)}%` : "";
  if (typeof v === "boolean") return v ? "Y" : "";
  return v ?? "";
}

function filtered() {
  const from = $("from").value ? new Date($("from").value + "T00:00:00").getTime() : 0;
  const to = $("to").value ? new Date($("to").value + "T23:59:59.999").getTime() : Infinity;
  const st = $("status").value;
  const site = $("site").value;
  const q = $("q").value.trim().toLowerCase();
  const tcol = view() === "jobs" ? "updated" : "ts";
  return data[view()].filter((r) => {
    const t = r[tcol] || 0;
    if (t < from || t > to) return false;
    if (st === "__unfinished" ? !UNFINISHED.has(r.status) : st && stateOf(r) !== st) return false;
    if (site && r.site !== site) return false;
    if (q && !COLS[view()].some((c) => String(r[c] ?? "").toLowerCase().includes(q))) return false;
    return true;
  });
}

function render() {
  const cols = COLS[view()].filter((c) => !hidden[view()].includes(c));
  const head = $("head");
  head.textContent = "";
  const th0 = document.createElement("th");
  const all = document.createElement("input");
  all.type = "checkbox";
  all.onchange = () => { for (const r of filtered()) all.checked ? selected.add(keyOf(r)) : selected.delete(keyOf(r)); render(); };
  th0.appendChild(all);
  head.appendChild(th0);
  for (const c of cols) { const th = document.createElement("th"); th.textContent = NAMES[c] || c; head.appendChild(th); }

  const list = filtered();
  const body = $("body");
  body.textContent = "";
  for (const r of list) {
    const tr = document.createElement("tr");
    const k = keyOf(r);
    if (selected.has(k)) tr.className = "sel";
    const td0 = document.createElement("td");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = selected.has(k);
    chk.onchange = () => { chk.checked ? selected.add(k) : selected.delete(k); tr.className = chk.checked ? "sel" : ""; updateButtons(); };
    td0.appendChild(chk);
    tr.appendChild(td0);
    for (const c of cols) {
      const td = document.createElement("td");
      td.textContent = cell(r, c);
      if (c === "status" || c === "event") td.className = { completed: "ok", failed: "bad", blocked: "bad", incomplete: "warn", interrupted: "warn", cancelled: "warn" }[r[c]] || "";
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  $("count").textContent = `${list.length} / ${data[view()].length}건`;
  updateButtons();
}

const keyOf = (r) => (view() === "jobs" ? r.id : `${r.job_id}|${r.seq}`);

// 이벤트 보기에서 고른 행은 해당 job으로 바꿔 실행함
function selectedJobIds() {
  if (view() === "jobs") return [...selected];
  return [...new Set([...selected].map((k) => k.split("|")[0]).filter((x) => x && x !== "null"))];
}

function updateButtons() {
  const ids = selectedJobIds();
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const can = ids.filter((id) => UNFINISHED.has(jobs.get(id)?.status));
  $("resume").disabled = !can.length;
  $("resume").textContent = can.length ? `이어 받기(${can.length})` : "이어 받기";
  const canRe = ids.filter((id) => jobs.has(id) && !["queued", "downloading", "finalizing"].includes(jobs.get(id).status));
  $("restart").disabled = !canRe.length;
  $("restart").textContent = canRe.length ? `다시 받기(${canRe.length})` : "다시 받기";
}

function fillSelect(id, values, label, keep = []) {
  const sel = $(id);
  const cur = sel.value;
  sel.textContent = "";
  for (const [v, t] of [["", label], ...keep, ...values.map((v) => [v, STATUS_KO[v] || v])]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = t;
    sel.appendChild(o);
  }
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
}

function buildColsMenu() {
  const box = $("cols");
  box.textContent = "";
  for (const c of COLS[view()]) {
    const l = document.createElement("label");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = !hidden[view()].includes(c);
    chk.onchange = async () => {
      hidden[view()] = chk.checked ? hidden[view()].filter((x) => x !== c) : [...hidden[view()], c];
      await chrome.storage.local.set({ log_hidden_cols: hidden });
      render();
    };
    l.append(chk, " ", NAMES[c] || c);
    box.appendChild(l);
  }
}

async function load() {
  const [{ jobs }, events] = await Promise.all([send({ type: "jobs" }), db.all("log")]);
  data = { jobs: jobs || [], events: events.sort((a, b) => b.seq - a.seq) };
  const rows = data[view()];
  fillSelect("status", [...new Set(rows.map(stateOf))].filter(Boolean).sort(), "전체 상태", [["__unfinished", "미완료 전체(실패·미완료·취소·중단)"]]);
  fillSelect("site", [...new Set(rows.map((r) => r.site))].filter(Boolean).sort(), "전체 사이트");
  render();
}

function exportRows(kind) {
  const cols = COLS[view()].filter((c) => !hidden[view()].includes(c));
  const list = filtered().map((r) => Object.fromEntries(cols.map((c) => [c, c === "progress" ? r.progress?.percent ?? "" : r[c] ?? ""])));
  const name = `fdh_${view()}_${stamp()}`;
  if (kind === "json") return download(`${name}.json`, JSON.stringify(list, null, 2), "application/json");
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  download(`${name}.csv`, "﻿" + [cols.join(","), ...list.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n"), "text/csv");
}

$("resume").onclick = async () => {
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const ids = selectedJobIds().filter((id) => UNFINISHED.has(jobs.get(id)?.status));
  const r = await send({ type: "resume", ids });
  $("msg").textContent = `이어 받기 ${r.resumed?.length ?? 0}건` + (r.blocked?.length ? `, 차단 ${r.blocked.length}건(${r.blocked.map((b) => `${b.label} ${b.code}`).join(", ")})` : "");
  selected.clear();
  load();
};

$("restart").onclick = async () => {
  const ids = selectedJobIds();
  if (!confirm(`${ids.length}건을 처음부터 다시 받음? 받아 둔 세그먼트는 삭제됨`)) return;
  const r = await send({ type: "restart", ids });
  $("msg").textContent = `다시 받기 ${r.restarted?.length ?? 0}건` + (r.blocked?.length ? `, 차단 ${r.blocked.length}건` : "");
  selected.clear();
  load();
};

$("clear").onclick = async () => {
  if (!confirm("이벤트 로그와 끝난 작업 기록을 삭제함? 이어 받기 대상도 사라짐")) return;
  await db.clear("log");
  for (const j of data.jobs) {
    if (["queued", "downloading", "finalizing"].includes(j.status)) continue;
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

$("csv").onclick = () => exportRows("csv");
$("json").onclick = () => exportRows("json");
$("colbtn").onclick = () => { buildColsMenu(); $("cols").classList.toggle("open"); };
$("view").onchange = () => { selected.clear(); $("cols").classList.remove("open"); load(); };
for (const id of ["from", "to", "status", "site"]) $(id).onchange = render;
$("q").oninput = render;

chrome.storage.local.get("log_hidden_cols").then(({ log_hidden_cols: h }) => {
  if (h) hidden = { jobs: h.jobs || [], events: h.events || [] };
  load();
});

// 진행 중 작업이 있으면 주기적으로 갱신함
setInterval(() => {
  if (data.jobs.some((j) => ["queued", "downloading", "finalizing"].includes(j.status))) load();
}, 2000);
