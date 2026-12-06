import { fmtBytes, fmtDur } from "../pages/util.js";
import { icon } from "../ui/icons.js";
import { applyTheme, toggleTheme, currentTheme } from "../ui/theme.js";

const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
const MODES = ["popup", "window", "sidebar", "floating"];
const MODE_NAME = { popup: "박스형", window: "윈도우형", sidebar: "사이드바", floating: "플로팅" };
const MODE = MODES.includes(new URLSearchParams(location.search).get("mode")) ? new URLSearchParams(location.search).get("mode") : "popup";
const NEXT = MODES[(MODES.indexOf(MODE) + 1) % MODES.length];
const LIVE = new Set(["queued", "downloading", "finalizing"]);
const FAIL = new Set(["failed", "incomplete", "interrupted", "cancelled"]);

let tab = null;
let preferred = 1080;

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null && k !== false) e.append(k);
  return e;
}

function iconButton(name, cls, title, onclick, disabled = false) {
  const b = el("button", { className: `ib ${cls}`, title, disabled }, icon(name, 18));
  if (onclick) b.onclick = onclick;
  return b;
}

function thumb(poster, dur) {
  return el("div", { className: "thumb" },
    poster && el("img", { src: poster, alt: "" }),
    icon("play", 22),
    dur ? el("span", { className: "dur", textContent: fmtDur(dur) }) : null);
}

const mbps = (bw) => (bw ? `${(bw / 1e6).toFixed(1)} Mbps` : "");
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };

// ---------- 영상 감지 ----------
// 감지 상태 뱃지는 카드마다 이름으로 다시 판정한 중복 여부를 따름
let detList = [];
let detScanning = false;
let suggested = "";
let suggestSig = "";

async function renderDetected() {
  const { list, preferred_quality, scanning } = await send({ type: "detected", tabId: tab.id });
  preferred = preferred_quality;
  detList = list ?? [];
  detScanning = scanning;

  // 스마트 네이밍 이름은 탭 주소·제목이 바뀔 때만 다시 받음
  const sig = `${tab.url}|${tab.title}`;
  if (detList.length && suggestSig !== sig) {
    suggestSig = sig;
    suggested = (await send({ type: "naming:suggest", tabId: tab.id }).catch(() => null))?.name || "";
  }
  const box = $("detected");
  box.textContent = "";
  renderDetState(detList, scanning);
  if (!list?.length) {
    box.append(el("p", { className: "empty", textContent: scanning ? "페이지를 살피는 중" : "이 페이지에서 찾은 영상 없음. 영상을 재생하면 나타남" }));
    return;
  }
  for (const e of list) box.append(detectCard(e));
}

function renderDetState(list, scanning) {
  const fresh = list.filter((e) => !e.dup).length;
  const [cls, text] = list.length
    ? fresh ? ["found", "검색 완료"] : ["dup", "중복"]
    : scanning ? ["scanning", "검색 중"] : ["none", "검색 종료"];
  $("detBadge").className = `badge ${cls}`;
  $("detBadge").textContent = text;
  $("detBadge").title = `감지 항목 ${list.length}건`;
  $("site").textContent = hostOf(tab.url);
  postStatus();
}

// 플로팅이 접혔을 때 알약에 보일 상태: 받는 중 > 오류 > 검색 완료 > 완료
let jobList = [];
function postStatus() {
  if (MODE !== "floating") return;
  const live = jobList.filter((j) => j.status === "downloading" || j.status === "finalizing");
  const last = jobList.find((j) => !LIVE.has(j.status) && j.status !== "paused");
  const fresh = detList.filter((e) => !e.dup).length;
  let s = { kind: "", text: "" };
  if (live.length) s = { kind: "", text: `받는 중 ${Math.floor(live.reduce((a, j) => a + jobView(j).pct, 0) / live.length)}%` };
  else if (last && FAIL.has(last.status) && last.status !== "cancelled") s = { kind: "error", text: "오류 !" };
  else if (fresh) s = { kind: "found", text: `검색 완료 ${fresh}` };
  else if (last?.status === "completed") s = { kind: "done", text: "완료 ✓" };
  parent.postMessage({ fdh: "status", ...s }, "*");
}

function detectCard(e) {
  const card = el("div", { className: "card" });
  const name = el("input", { className: "name", value: suggested || tab.title || e.page_title || "video", spellcheck: false });
  const go = el("button", { className: "go" }, icon("download", 16), "받기");
  const meta = el("div", { className: "meta" });
  let sel = null;
  let variant = e.variants?.[0];

  if (e.kind === "hls" && e.variants?.length > 1) {
    sel = el("select", { className: "pill" });
    const best = e.variants.find((v) => v.height && v.height <= preferred) ?? e.variants[e.variants.length - 1];
    for (const v of e.variants) sel.append(el("option", { value: v.url, textContent: v.height ? `${v.height}p` : mbps(v.bandwidth) || "기본", selected: v === best }));
    variant = best;
  }
  const sizeEl = el("span", { className: "size" });
  const fmt = el("div", { className: "fmt" }, e.kind === "hls" ? "HLS" : e.ext.toUpperCase(),
    sel ?? (variant?.height ? el("span", { className: "pill", textContent: `${variant.height}p` }) : null));

  // HLS 크기는 대역폭 × 길이로 어림함
  const updateInfo = () => {
    if (e.kind === "direct") sizeEl.textContent = fmtBytes(e.size) || "";
    else sizeEl.textContent = variant?.bandwidth && variant?.duration ? fmtBytes((variant.bandwidth * variant.duration) / 8) : "";
    const parts = [variant?.encryption ?? "", e.kind === "hls" ? mbps(variant?.bandwidth) : "", variant?.codecs?.split(",")[0] ?? ""].filter(Boolean);
    meta.className = "meta";
    meta.textContent = parts.join(" · ");
  };
  if (sel) sel.onchange = () => { variant = e.variants.find((v) => v.url === sel.value); updateInfo(); };
  updateInfo();

  // 중복이면 카드를 빨간 배경으로 바꾸고 일치한 목록 코드를 보임
  let dup = e.dup;
  const showDup = () => {
    card.classList.toggle("dup", !!dup);
    if (dup) { meta.className = "meta dupinfo"; meta.textContent = `중복 · 파일목록에 ${dup.match} 있음`; }
    else updateInfo();
  };
  const refreshDup = async () => {
    dup = (await send({ type: "dupcheck", filename: name.value })).dup;
    e.dup = dup;
    showDup();
    renderDetState(detList, detScanning);
  };
  let t;
  name.oninput = () => { clearTimeout(t); t = setTimeout(refreshDup, 250); };

  go.onclick = async () => {
    if (dup?.kind === "queued") { alert(`이미 받는 중: ${dup.match}`); return; }
    if (dup && !confirm(`이미 받은 영상임\n${dup.match}\n\n그래도 받을까?`)) return;
    go.disabled = true;
    const r = await send({ type: "enqueue", tabId: tab.id, entryId: e.id, variantUrl: sel?.value ?? variant?.url, filename: name.value, force: !!dup });
    if (r.blocked) { dup = r.blocked; showDup(); go.disabled = false; }
    else if (r.error) { meta.className = "meta err"; meta.textContent = r.error; go.disabled = false; }
    else { go.replaceChildren("추가됨"); renderJobs(); }
  };

  card.append(name, el("div", { className: "body" },
    thumb(e.poster, variant?.duration || e.duration),
    el("div", { className: "info" }, el("div", { className: "row" }, sizeEl, fmt, go), meta)));
  showDup();
  refreshDup();
  return card;
}

// ---------- 다운로드 목록 ----------
const speedOf = new Map();

function rate(j, got) {
  const now = Date.now();
  const s = speedOf.get(j.id);
  if (!s) { speedOf.set(j.id, { got, t: now, v: 0 }); return 0; }
  const dt = (now - s.t) / 1000;
  if (dt >= 1) {
    const v = Math.max(0, (got - s.got) / dt);
    s.v = s.v ? s.v * 0.6 + v * 0.4 : v;
    s.got = got;
    s.t = now;
  }
  return s.v;
}

const hms = (sec) => {
  sec = Math.round(sec);
  const p = (n) => String(n).padStart(2, "0");
  const h = Math.floor(sec / 3600);
  return h ? `${h}:${p(Math.floor(sec / 60) % 60)}:${p(sec % 60)}` : `${p(Math.floor(sec / 60))}:${p(sec % 60)}`;
};

function jobView(j) {
  const p = j.progress;
  const got = p?.fetched_bytes_count ?? j.bytes ?? 0;
  let pct = j.status === "completed" ? 100 : j.status === "paused" ? j.paused_percent ?? 0 : p?.percent ?? (j.segments_total ? (j.segments_done / j.segments_total) * 100 : 0);
  pct = Math.max(0, Math.min(100, pct));
  let bar = "";
  let info = "";
  let err = false;

  if (LIVE.has(j.status)) {
    if (j.status === "queued") info = "대기 중";
    else if (j.status === "finalizing") info = p?.converting ? `${p.converting.toUpperCase()}로 변환 중 ${Math.round(p.convert_percent || 0)}%` : "마무리 중";
    else {
      const v = rate(j, got);
      const left = v && pct > 0 && pct < 100 ? ((got / pct) * (100 - pct)) / v : 0;
      info = [got && `${fmtBytes(got)} 받음`, v && `${fmtBytes(v)}/s`, left && `남은 시간 ${hms(left)}`].filter(Boolean).join(" · ");
    }
  } else if (j.status === "paused") { bar = "pause"; info = [got && `${fmtBytes(got)} 받음`, "일시정지됨"].filter(Boolean).join(" · "); }
  else if (j.status === "completed") { bar = "done"; info = "저장됨"; }
  else if (FAIL.has(j.status)) {
    bar = "fail"; err = true;
    info = j.status === "cancelled" ? "취소됨" : j.error || { incomplete: "일부 구간을 받지 못함", interrupted: "중단됨" }[j.status] || j.reason || "실패";
  }
  return { pct, bar, info, err, got };
}

function jobCard(j) {
  const v = jobView(j);
  const live = LIVE.has(j.status);
  const done = j.status === "completed";
  const paused = j.status === "paused";
  const failed = FAIL.has(j.status);
  const act = (type, extra = {}) => async () => { await send({ type, ...extra }); renderJobs(); };

  const ext = (j.ext || (j.kind === "direct" ? j.filename.split(".").pop() : "") || "HLS").toUpperCase();
  const title = j.kind === "hls" && j.ext ? `${j.filename}.${j.ext}` : j.filename;
  const size = j.out_bytes || (done ? j.bytes : 0) || j.size || 0;

  // 삭제 하나로 취소·목록 제거까지 처리함. 받는 중이면 취소한 뒤 받던 데이터를 지움
  const del = async () => {
    const what = done ? "저장된 파일을 디스크에서 지우고 목록에서 뺌" : live || paused ? "받기를 취소하고 받던 데이터를 지움" : "받던 데이터를 지우고 목록에서 뺌";
    if (!confirm(`${what}\n${title}\n\n되돌릴 수 없음. 지울까?`)) return;
    await send({ type: "delete-file", id: j.id });
    renderJobs();
  };

  const fn = el("div", { className: "fn" },
    iconButton("folder", "folder", "폴더 열기", act("show", { id: j.id }), !done),
    iconButton("trash", "del", "삭제", del),
    iconButton("refresh", "redo", done ? "재다운로드" : "다시 시도",
      done ? act("restart", { ids: [j.id], force: true }) : act("resume", { ids: [j.id] }), !(done || failed)),
    j.status === "downloading"
      ? iconButton("pause", "pause", "일시정지", act("pause", { id: j.id }))
      : iconButton("download", "resume", "받기(재개)", act("resume", { ids: [j.id] }), !paused));

  return el("div", { className: "card" },
    el("div", { className: "title" }, el("span", { textContent: title })),
    el("div", { className: "body" },
      thumb(j.poster, j.duration_total_s),
      el("div", { className: "info" },
        el("div", { className: "row" },
          el("span", { className: "size", textContent: fmtBytes(size) }),
          el("div", { className: "fmt" }, ext, j.height ? el("span", { className: "pill", textContent: `${j.height}p` }) : null),
          fn),
        el("div", { className: `bar ${v.bar}` }, el("i", { style: `width:${v.pct}%` }), el("b", { textContent: `${Math.floor(v.pct)}%` })),
        el("div", { className: `meta${v.err ? " err" : ""}`, textContent: v.info }))));
}

let lastSig = "";
async function renderJobs() {
  const { jobs } = await send({ type: "jobs" });

  // 진행 중·일시정지 + 최근 끝난 10건. 전체는 로그 페이지에서 봄
  const shown = jobs.filter((j) => !j.hidden && j.status !== "blocked");
  const live = shown.filter((j) => LIVE.has(j.status) || j.status === "paused");
  const recent = shown.filter((j) => !live.includes(j)).slice(0, 10);
  const list = [...live, ...recent];
  jobList = list;
  postStatus();

  // 바뀐 것이 없으면 다시 그리지 않음(호버·포커스 유지)
  const sig = JSON.stringify(list.map((j) => [j.id, j.status, Math.floor(jobView(j).pct), j.progress?.fetched_bytes_count]));
  if (sig === lastSig) return;
  lastSig = sig;

  const box = $("jobs");
  if (!list.length) { box.replaceChildren(el("p", { className: "empty", textContent: "받은 영상 없음" })); return; }
  box.replaceChildren(...list.map(jobCard));
}

// ---------- 헤더 ----------
function themeIcon() {
  $("theme").replaceChildren(icon(currentTheme() === "dark" ? "sun" : "moon", 20));
}

$("openLog").append(icon("log", 20));
$("openSettings").append(icon("gear", 20));
$("switchMode").append(icon("windows", 20));
$("switchMode").title = `창 전환 → ${MODE_NAME[NEXT]}`;
$("switchMode").onclick = switchMode;
$("theme").onclick = async () => { await toggleTheme(); themeIcon(); };
$("openLog").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/pages/log.html") });
// 확장을 다시 불러오기 전(manifest에 설정 페이지가 없을 때)에도 열리게 직접 탭으로 여는 길을 둠
$("openSettings").onclick = () => chrome.runtime.openOptionsPage().catch(() =>
  chrome.tabs.create({ url: chrome.runtime.getURL("src/options/options.html") }));

// ---------- 창 전환 ----------
// 박스형 → 윈도우형 → 사이드바 → 플로팅 → 박스형 순서. 다음 형태를 툴바 기본값으로 저장하고 바로 연 뒤 지금 패널을 닫음
// 사이드바·박스형 열기는 클릭 직후에만 허용되므로 저장보다 먼저 부름
async function switchMode() {
  const opened = NEXT === "sidebar" ? chrome.sidePanel.open({ windowId: tab.windowId }) : null;
  await send({ type: "settings:set", patch: { panel_mode: NEXT } });
  await opened;
  if (NEXT === "popup") {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
  } else if (NEXT !== "sidebar") {
    await send({ type: "panel:open", mode: NEXT, tabId: tab.id });
  }
  closeSelf();
}

function closeSelf() {
  if (MODE === "floating") parent.postMessage({ fdh: "close" }, "*");
  else if (MODE === "sidebar" && chrome.sidePanel.close) chrome.sidePanel.close({ windowId: tab.windowId }).catch(() => window.close());
  else window.close();
}

// 박스형 외 형태는 열어 둔 채로 쓰므로 감지 목록도 갱신함. 이름을 고치는 중이면 건드리지 않음
let detSig = "";
async function refreshDetected() {
  if ($("detected").contains(document.activeElement)) return;
  const r = await send({ type: "detected", tabId: tab.id });
  const sig = JSON.stringify([r.scanning, (r.list ?? []).map((e) => [e.id, e.dup, e.variants?.map((v) => [v.duration, v.encryption])])]);
  if (sig !== detSig) { detSig = sig; await renderDetected(); }
}

// 사이드바는 같은 창의 활성 탭을 따라감
async function followTab(tabId) {
  tab = await chrome.tabs.get(tabId);
  detSig = "";
  await refreshDetected();
}

(async () => {
  document.body.classList.add(`mode-${MODE}`);
  await applyTheme();
  themeIcon();
  // ?tab=ID: 별도 창이나 테스트에서 대상 탭을 지정함
  const want = Number(new URLSearchParams(location.search).get("tab"));
  tab = want ? await chrome.tabs.get(want) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

  // 패널을 열면 툴바의 완료·오류 표시를 지움
  send({ type: "panel:opened" });
  await renderDetected();
  await renderJobs();
  setInterval(renderJobs, 1000);
  if (MODE === "popup") return;
  setInterval(refreshDetected, 2000);
  if (MODE === "sidebar") {
    chrome.tabs.onActivated.addListener((a) => { if (a.windowId === tab.windowId) followTab(a.tabId); });
    chrome.tabs.onUpdated.addListener((id, c) => { if (id === tab.id && (c.url || c.title)) followTab(id); });
  }
})();
