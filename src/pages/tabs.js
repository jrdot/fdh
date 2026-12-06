// 전체 탭: 열린 탭마다 감지한 영상을 모아 보고, 여러 탭 항목을 한 번에 받음
import { icon } from "../ui/icons.js";
import { fmtBytes, fmtDur, send } from "./util.js";
import { shell, el, nf } from "./shell.js";

const $ = (id) => document.getElementById(id);
const LIVE = new Set(["queued", "downloading", "finalizing"]);
const FAIL = new Set(["failed", "incomplete", "interrupted", "cancelled"]);
const STATE = { queued: ["대기", ""], downloading: ["받는 중", "downloading"], finalizing: ["마무리", "downloading"], paused: ["일시정지", "incomplete"],
  completed: ["완료", "completed"], failed: ["실패", "failed"], incomplete: ["미완료", "incomplete"], interrupted: ["중단", "interrupted"], cancelled: ["취소", "cancelled"] };

let tabs = [];
let det = new Map();
let jobs = [];
let preferred = 1080;
let scope = "found";
let selfTab = null;
let currentTab = null;
const folded = new Set();
const selected = new Set();
const choice = new Map();
const dups = new Map();

const hostPath = (u) => { try { const x = new URL(u); return x.hostname + x.pathname; } catch { return u || ""; } };
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
const base = (u) => { try { return decodeURIComponent(new URL(u).pathname.split("/").pop()).replace(/\.[^.]+$/, ""); } catch { return ""; } };
const keyOf = (t, e) => `${t.id}|${e.id}`;

// 항목 이름: 탭의 첫 영상은 탭 제목, 나머지는 주소의 파일 이름
// 스마트 네이밍 결과가 있으면 그것을 씀
const suggested = new Map();
const nameOf = (t, e, i) => (i === 0 || e.kind === "hls" ? suggested.get(t.id) || t.title || e.page_title : base(e.url) || t.title) || "video";

function variantOf(t, e) {
  const url = choice.get(keyOf(t, e));
  if (url) return e.variants?.find((v) => v.url === url);
  if (!e.variants?.length) return null;
  return e.variants.find((v) => v.height && v.height <= preferred) ?? e.variants[e.variants.length - 1];
}

function liveJob(t, e) {
  const urls = new Set([e.url, ...(e.variants ?? []).map((v) => v.url)]);
  return jobs.find((j) => (LIVE.has(j.status) || j.status === "paused") && (urls.has(j.media_url) || urls.has(j.master_url)));
}

function metaOf(e, v) {
  const res = v?.width && v?.height ? `${v.width}×${v.height}` : v?.height ? `${v.height}p` : "";
  const size = e.kind === "direct" ? fmtBytes(e.size) : v?.bandwidth && v?.duration ? `약 ${fmtBytes((v.bandwidth * v.duration) / 8)}` : "";
  return [res, v?.encryption, size].filter(Boolean).join(" · ");
}

function stateBadge(status) {
  const [t, c] = STATE[status] ?? [status, ""];
  return el("span", { className: `st ${c}`, textContent: t });
}

function itemRow(t, e, i) {
  const k = keyOf(t, e);
  const v = variantOf(t, e);
  const dup = dups.get(k) ?? e.dup;
  const job = liveJob(t, e);
  const row = el("div", { className: "item" });
  if (selected.has(k)) row.classList.add("sel");
  if (dup && !job) row.classList.add("dup");

  const chk = el("input", { type: "checkbox", checked: selected.has(k), disabled: !!job });
  chk.onchange = () => { chk.checked ? selected.add(k) : selected.delete(k); row.classList.toggle("sel", chk.checked); updateTop(); };

  let qual;
  if (e.kind === "hls" && e.variants?.length > 1) {
    qual = el("select", { className: "in" });
    for (const x of e.variants) qual.append(el("option", { value: x.url, textContent: x.height ? `${x.height}p` : x.bandwidth ? `${(x.bandwidth / 1e6).toFixed(1)} Mbps` : "오디오", selected: x === v }));
    qual.onchange = () => { choice.set(k, qual.value); render(); };
  } else qual = el("span", { className: "in", style: "display:inline-flex;align-items:center", textContent: v?.height ? `${v.height}p` : e.kind === "hls" ? "기본" : (e.ext || "").toUpperCase() || "원본" });

  let act;
  if (job) act = stateBadge(job.status);
  else {
    act = el("button", { className: dup ? "btn" : "btn primary" }, icon("download", 16), dup ? "그래도 받기" : "받기");
    act.onclick = async () => { act.disabled = true; await get([{ t, e, i }], !!dup); };
  }

  const name = nameOf(t, e, i);
  const dur = v?.duration || e.duration;
  row.append(chk,
    el("div", { className: "th" }, e.poster && el("img", { src: e.poster, alt: "" }), dur ? el("span", { textContent: fmtDur(dur) }) : null),
    el("div", { className: "it" }, el("b", { textContent: name, title: name }),
      el("small", { textContent: dup && !job ? `중복 · 파일목록에 ${dup.match} 있음${metaOf(e, v) ? " · " + metaOf(e, v) : ""}` : metaOf(e, v) })),
    el("span", { className: "kind", textContent: e.kind === "hls" ? "HLS" : (e.ext || "file").toUpperCase() }),
    qual,
    el("div", { className: "act" }, act));
  return row;
}

function groupBox(t) {
  const list = (det.get(t.id) ?? []).filter((e) => match(t, e));
  const g = el("section", { className: "group" });
  if (t.id === currentTab) g.classList.add("cur");
  if (folded.has(t.id)) g.classList.add("fold");

  const keys = list.map((e) => keyOf(t, e));
  const all = el("input", { type: "checkbox", checked: keys.length > 0 && keys.every((k) => selected.has(k)), disabled: !keys.length });
  all.onclick = (ev) => ev.stopPropagation();
  all.onchange = () => { for (const k of keys) all.checked ? selected.add(k) : selected.delete(k); render(); };
  const caret = el("span", { className: "caret", textContent: "▼" });
  caret.onclick = (ev) => { ev.stopPropagation(); folded.has(t.id) ? folded.delete(t.id) : folded.add(t.id); render(); };

  const head = el("div", { className: "ghead", title: "이 탭으로 전환" },
    caret, all,
    el("div", { className: "gt" },
      el("div", { className: "ttl" }, el("b", { textContent: t.title || t.url }), t.id === currentTab ? el("span", { className: "chip info", textContent: "현재 탭" }) : null),
      el("small", { textContent: hostPath(t.url) })),
    el("span", { className: "gcount" }, list.length ? `감지 ${list.length}` : "감지 없음", el("span", { textContent: "→", style: "font-size:16px" })));
  head.onclick = async () => {
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
  };
  g.append(head, el("div", { className: "items" }, ...list.map((e) => itemRow(t, e, (det.get(t.id) ?? []).indexOf(e)))));
  return g;
}

function match(t, e) {
  const q = $("q").value.trim().toLowerCase();
  if (!q) return true;
  return [t.title, t.url, e?.url, e?.page_title].some((x) => String(x ?? "").toLowerCase().includes(q));
}

function shownTabs() {
  const w = $("win").value;
  const q = $("q").value.trim().toLowerCase();
  return tabs.filter((t) => t.id !== selfTab
    && (!w || String(t.windowId) === w)
    && (scope === "all" || det.get(t.id)?.length)
    && (!q || match(t) || (det.get(t.id) ?? []).some((e) => match(t, e))));
}

let lastSig = "";
function render(force = true) {
  const list = shownTabs();
  const sig = JSON.stringify([list.map((t) => [t.id, t.title, t.url, (det.get(t.id) ?? []).map((e) => e.id + (e.dup ? "d" : ""))]),
    jobs.filter((j) => LIVE.has(j.status) || j.status === "paused").map((j) => [j.id, j.status]), currentTab, [...dups].map(([k, v]) => [k, !!v])]);
  if (!force && sig === lastSig) return;
  lastSig = sig;
  $("groups").replaceChildren(...(list.length ? list.map(groupBox)
    : [el("div", { className: "empty-box", textContent: scope === "found" ? "영상을 감지한 탭 없음. 영상이 있는 페이지에서 재생하면 나타남" : "조건에 맞는 탭 없음" })]));
  const others = tabs.filter((t) => t.id !== selfTab);
  const noDet = others.filter((t) => !det.get(t.id)?.length).length;
  const note = $("hiddenNote");
  if (scope === "found" && noDet) {
    const a = el("a", { textContent: "모든 탭 보기" });
    a.onclick = () => setScope("all");
    note.replaceChildren(`감지 없는 탭 ${noDet}개 숨김 · `, a);
  } else note.replaceChildren();
  const found = [...det.entries()].filter(([id]) => id !== selfTab).reduce((a, [, l]) => a + l.length, 0);
  const live = jobs.filter((j) => j.status === "downloading" || j.status === "finalizing").length;
  $("summary").textContent = `열린 탭 ${nf(others.length)} · 감지 ${nf(found)}건 · 받는 중 ${nf(live)}`;
  $("fold").textContent = list.length && list.every((t) => folded.has(t.id)) ? "모두 펼치기" : "모두 접기";
  updateTop();
}

function updateTop() {
  const n = pickSelected().length;
  $("getSel").disabled = !n;
  $("getSel").replaceChildren(icon("download", 16), n ? `선택 ${n}건 받기` : "선택 받기");
}

function pickSelected() {
  const out = [];
  for (const t of tabs) {
    const l = det.get(t.id) ?? [];
    l.forEach((e, i) => { if (selected.has(keyOf(t, e)) && !liveJob(t, e)) out.push({ t, e, i }); });
  }
  return out;
}

// 받기: 중복이 섞여 있으면 한 번만 묻고 함께 받음
async function get(items, force = false) {
  const dupN = items.filter(({ t, e }) => dups.get(keyOf(t, e)) ?? e.dup).length;
  if (dupN && !force && !confirm(`${dupN}건은 이미 받은 영상임. 그래도 함께 받을까?`)) return render();
  let ok = 0;
  const errs = [];
  for (const { t, e, i } of items) {
    const name = nameOf(t, e, i);
    const r = await send({ type: "enqueue", tabId: t.id, entryId: e.id, variantUrl: variantOf(t, e)?.url, filename: name, force: force || dupN > 0 });
    if (r?.error || r?.blocked) errs.push(`${name}: ${r.error || r.blocked.label}`);
    else { ok++; selected.delete(keyOf(t, e)); }
  }
  notice(`받기 ${ok}건 추가` + (errs.length ? ` · 실패 ${errs.length}건 (${errs.join(", ")})` : ""));
  await loadJobs();
  render();
}

function notice(t) {
  $("msg").hidden = false;
  $("msg").querySelector("span").textContent = t;
}

// 오른쪽 작업 목록: 진행·대기·일시정지 + 최근 끝난 것
function renderJobs() {
  const live = jobs.filter((j) => !j.hidden && (LIVE.has(j.status) || j.status === "paused"));
  const recent = jobs.filter((j) => !j.hidden && !live.includes(j) && j.status !== "blocked").slice(0, Math.max(0, 6 - live.length));
  const run = jobs.filter((j) => j.status === "downloading" || j.status === "finalizing").length;
  $("jobSum").textContent = `진행 ${run} · 대기 ${jobs.filter((j) => j.status === "queued").length}`;
  const box = $("jobs");
  const list = [...live, ...recent];
  if (!list.length) return box.replaceChildren(el("p", { className: "note", style: "padding:0 16px 16px", textContent: "받는 영상 없음" }));
  box.replaceChildren(...list.map((j) => {
    const title = j.kind === "hls" && j.ext ? `${j.filename}.${j.ext}` : j.filename;
    const pct = j.status === "completed" ? 100 : Math.max(0, Math.min(100, j.progress?.percent ?? (j.segments_total ? (j.segments_done / j.segments_total) * 100 : 0)));
    const got = j.progress?.fetched_bytes_count ?? j.bytes ?? 0;
    let info = "";
    let err = false;
    if (j.status === "queued") info = "대기 중";
    else if (j.status === "downloading") info = [`${Math.floor(pct)}%`, got && fmtBytes(got)].filter(Boolean).join(" · ");
    else if (j.status === "finalizing") info = "마무리 중";
    else if (j.status === "completed") info = "저장됨";
    else if (FAIL.has(j.status)) { err = true; info = `${j.error || j.reason || STATE[j.status]?.[0]} · 로그에서 이어 받기`; }
    else if (j.status === "paused") info = "일시정지됨";
    const showBar = j.status === "downloading" || j.status === "finalizing" || j.status === "paused";
    return el("div", { className: "job" },
      el("div", { className: "jt" }, el("b", { textContent: title, title }), stateBadge(j.status)),
      el("small", { textContent: j.site || hostOf(j.page_url) }),
      showBar ? el("div", { className: "jbar" }, el("i", { style: `width:${pct}%` })) : null,
      el("span", { className: `ji${err ? " err" : ""}`, textContent: info }));
  }));
}

async function loadJobs() {
  jobs = (await send({ type: "jobs" })).jobs ?? [];
  renderJobs();
}

async function loadTabs() {
  tabs = await chrome.tabs.query({});
  const wins = await chrome.windows.getAll();
  const focused = wins.find((w) => w.focused)?.id;
  const sel = $("win");
  const cur = sel.value;
  sel.replaceChildren(el("option", { value: "", textContent: "창 전체" }),
    ...wins.map((w, i) => el("option", { value: String(w.id), textContent: `창 ${i + 1}${w.id === focused ? " (현재)" : ""}${w.incognito ? " · 시크릿" : ""}` })));
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";

  // 현재 탭: 마지막으로 쓴 일반 창의 활성 탭(이 화면 제외)
  const actives = tabs.filter((t) => t.active && t.id !== selfTab).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  currentTab = actives[0]?.id ?? null;

  const keys = tabs.map((t) => `tab:${t.id}`);
  const got = await chrome.storage.session.get(keys);
  det = new Map(tabs.map((t) => [t.id, got[`tab:${t.id}`] ?? []]));
  const s = await send({ type: "settings:get" });
  preferred = s?.preferred_quality ?? preferred;
}

// 감지 목록의 중복 표시는 탭에 이름으로 다시 판정함
async function refreshDups() {
  for (const t of tabs) {
    const l = det.get(t.id) ?? [];
    const sig = `${t.url}|${t.title}`;
    if (l.length && suggested.get(`${t.id}:sig`) !== sig) {
      suggested.set(`${t.id}:sig`, sig);
      suggested.set(t.id, (await send({ type: "naming:suggest", tabId: t.id }).catch(() => null))?.name || "");
    }
    for (let i = 0; i < l.length; i++) {
      const r = await send({ type: "dupcheck", filename: nameOf(t, l[i], i) });
      dups.set(keyOf(t, l[i]), r?.dup ?? null);
    }
  }
}

function setScope(v) {
  scope = v;
  for (const x of $("scope").querySelectorAll("button")) x.classList.toggle("on", x.dataset.v === v);
  render();
}

async function reload() {
  await loadTabs();
  await refreshDups();
  render(false);
}

for (const b of $("scope").querySelectorAll("button")) b.onclick = () => setScope(b.dataset.v);
$("win").onchange = () => render();
$("q").oninput = () => render();
$("fold").onclick = () => {
  const list = shownTabs();
  const allFolded = list.every((t) => folded.has(t.id));
  for (const t of list) allFolded ? folded.delete(t.id) : folded.add(t.id);
  render();
};
$("getSel").onclick = () => get(pickSelected());
$("toLog").append(icon("log", 18));
$("msg").querySelector("button").append(icon("x", 16));
$("msg").querySelector("button").onclick = () => { $("msg").hidden = true; };

await shell("tabs");
selfTab = (await chrome.tabs.getCurrent())?.id ?? null;
await loadJobs();
await reload();
render();

// 탭·감지 변화를 따라감
let timer;
const later = () => { clearTimeout(timer); timer = setTimeout(reload, 300); };
chrome.tabs.onUpdated.addListener((id, info) => { if (info.title || info.url || info.status === "complete") later(); });
chrome.tabs.onRemoved.addListener(later);
chrome.tabs.onCreated.addListener(later);
chrome.tabs.onActivated.addListener(later);
chrome.storage.session.onChanged.addListener((c) => { if (Object.keys(c).some((k) => k.startsWith("tab:"))) later(); });
setInterval(async () => { await loadJobs(); render(false); }, 2000);
