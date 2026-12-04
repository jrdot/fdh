import { fmtBytes, fmtDur } from "../pages/util.js";

const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
const STATUS_KO = { queued: "대기", downloading: "받는 중", finalizing: "마무리", completed: "완료", failed: "실패", incomplete: "미완료", cancelled: "취소", interrupted: "중단" };

let tab = null;
let preferred = 1080;

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function variantLabel(v) {
  const parts = [];
  if (v.height) parts.push(`${v.height}p`);
  if (v.bandwidth) parts.push(`${(v.bandwidth / 1e6).toFixed(1)}Mbps`);
  if (v.duration) parts.push(fmtDur(v.duration));
  return parts.join(" · ") || "기본";
}

// 이름 입력이 바뀔 때마다 파일목록과 대조해 중복 표시를 갱신함
async function refreshDup(input, dupEl, btn) {
  const { dup } = await send({ type: "dupcheck", filename: input.value });
  dupEl.textContent = dup ? `${dup.label} 파일목록에 있음: ${dup.match}` : "";
  btn.disabled = !!dup;
}

async function renderDetected() {
  const { list, preferred_quality } = await send({ type: "detected", tabId: tab.id });
  preferred = preferred_quality;
  const box = $("detected");
  box.textContent = "";
  if (!list?.length) { box.append(el("p", { className: "muted", textContent: "감지된 미디어 없음. 영상을 재생하면 나타남" })); return; }

  for (const e of list) {
    const name = el("input", { className: "name", value: tab.title || e.page_title || "video" });
    const dupEl = el("div", { className: "dup" });
    const btn = el("button", { textContent: "받기" });
    let sel = null;
    if (e.kind === "hls" && e.variants?.length > 1) {
      sel = el("select");
      const best = e.variants.find((v) => v.height && v.height <= preferred) ?? e.variants[e.variants.length - 1];
      for (const v of e.variants) sel.append(el("option", { value: v.url, textContent: variantLabel(v), selected: v === best }));
    }
    const kindText = e.kind === "hls" ? `HLS${e.variants?.length === 1 ? " · " + variantLabel(e.variants[0]) : ""}` : `${e.ext.toUpperCase()} · ${fmtBytes(e.size)}`;
    const meta = el("div", { className: "meta", textContent: `${kindText} — ${e.url}` });
    const remove = el("button", { textContent: "×", title: "목록에서 제거" });

    btn.onclick = async () => {
      btn.disabled = true;
      const r = await send({ type: "enqueue", tabId: tab.id, entryId: e.id, variantUrl: sel?.value, filename: name.value });
      if (r.blocked) dupEl.textContent = `${r.blocked.label} 받지 않음: ${r.blocked.match}`;
      else if (r.error) { dupEl.textContent = r.error; btn.disabled = false; }
      else { btn.textContent = "추가됨"; renderJobs(); }
    };
    remove.onclick = async () => { await send({ type: "remove-detected", tabId: tab.id, entryId: e.id }); renderDetected(); };
    let t;
    name.oninput = () => { clearTimeout(t); t = setTimeout(() => refreshDup(name, dupEl, btn), 250); };

    box.append(el("div", { className: "item" }, meta, el("div", { className: "row" }, name, sel, btn, remove), dupEl));
    refreshDup(name, dupEl, btn);
  }
}

async function renderJobs() {
  const { jobs } = await send({ type: "jobs" });
  const box = $("jobs");
  box.textContent = "";

  // 진행 중 + 최근 끝난 10건만 보임. 전체는 로그 페이지에서 봄
  const live = jobs.filter((j) => ["queued", "downloading", "finalizing"].includes(j.status));
  const recent = jobs.filter((j) => !live.includes(j) && j.status !== "blocked").slice(0, 10);
  if (!live.length && !recent.length) { box.append(el("p", { className: "muted", textContent: "작업 없음" })); return; }

  for (const j of [...live, ...recent]) {
    const p = j.progress;
    const pct = p?.percent ?? (j.status === "completed" ? 100 : 0);
    const info = [STATUS_KO[j.status] || j.status];
    if (p && j.status !== "completed") info.push(`${pct.toFixed(1)}%`);
    if (p?.fetched_bytes_count) info.push(fmtBytes(p.fetched_bytes_count));
    if (p?.segments_total) info.push(`${p.segments_done}/${p.segments_total}${p.segments_skipped ? ` (건너뜀 ${p.segments_skipped})` : ""}`);
    if (j.reason && j.status !== "completed") info.push(j.reason);
    const item = el("div", { className: "item" },
      el("div", {}, el("span", { className: `st-${j.status}`, textContent: `[${info[0]}] ` }), j.filename),
      el("div", { className: "meta", textContent: info.slice(1).join(" · ") }),
    );
    if (live.includes(j)) {
      item.append(el("div", { className: "bar" }, el("i", { style: `width:${pct}%` })));
      const stop = el("button", { textContent: "취소" });
      stop.onclick = async () => { await send({ type: "abort", id: j.id }); renderJobs(); };
      item.append(el("div", { className: "row" }, stop));
    }
    box.append(item);
  }
}

async function initSettings() {
  const s = await send({ type: "settings:get" });
  $("maxc").value = s.max_concurrent_downloads;
  $("pq").value = String(s.preferred_quality);
  $("dir").value = s.download_directory;
  $("maxc").onchange = () => send({ type: "settings:set", patch: { max_concurrent_downloads: Math.max(1, Math.min(10, Number($("maxc").value) || 1)) } });
  $("pq").onchange = () => send({ type: "settings:set", patch: { preferred_quality: Number($("pq").value) } }).then(renderDetected);
  $("dir").onchange = () => send({ type: "settings:set", patch: { download_directory: $("dir").value.trim() } });
}

$("openLog").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/pages/log.html") });
$("openFiles").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/pages/files.html") });

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await initSettings();
  await renderDetected();
  await renderJobs();
  setInterval(renderJobs, 500);
})();
