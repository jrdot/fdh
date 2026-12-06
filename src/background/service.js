// FDH service worker: 감지, 큐, 헤더 재현, 저장, 로그
// 처리 흐름(webRequest 감지 → DNR 헤더 재현 → offscreen Worker → OPFS → downloads)은 VDH 동작 분석 참고
import { classifyResponse, directSize, header } from "../lib/detect.js";
import { isMaster, parseMaster, parseMedia, pickVariant } from "../lib/m3u8.js";
import { extractCode, normCode, normName, codeMatches, classify, LABELS } from "../lib/videocode.js";
import { withExt, joinDir, extFromUrl, sanitize } from "../lib/filename.js";
import { NAMING_DEFAULTS, resolve as resolveNaming, buildName, pageInfo } from "../lib/naming.js";
import * as db from "../lib/db.js";
import { badgeState } from "../lib/status.js";
import { toolbarIcons, NOTIFY_ICON } from "../lib/icon.js";
import { PANEL_MODES, applyPanelMode, openPanelWindow, toggleFloating } from "./panel.js";

const DEFAULT_SETTINGS = {
  max_concurrent_downloads: 6,
  preferred_quality: 1080,
  download_directory: "",
  save_format: "mp4",
  block_dup: true,
  auto_add_files: true,
  panel_mode: "popup",
  theme: "system",
  ...NAMING_DEFAULTS,

  // 상태별 표시 위치(설정 > 알림). badge_*: 툴바 아이콘, notify_*: 데스크톱 알림
  badge_scanning: true,
  badge_found: true,
  badge_downloading: true,
  badge_none: true,
  badge_completed: true,
  badge_error: true,
  badge_dup: true,
  notify_scanning: false,
  notify_found: false,
  notify_downloading: false,
  notify_none: false,
  notify_complete: true,
  notify_error: true,
  notify_dup: false,
};
const FINAL = new Set(["completed", "failed", "incomplete", "cancelled", "interrupted", "blocked"]);
const KEEP_HEADERS = ["referer", "origin", "cookie", "authorization"];

// ---------- 설정 ----------
async function settings() {
  const { settings: s } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(s || {}) };
}

// 읽고 고쳐 쓰는 사이에 다른 변경이 끼면 앞 변경이 사라지므로 차례대로 저장함
let settingsLock = Promise.resolve();
function saveSettings(patch) {
  const run = settingsLock.then(async () => {
    const s = { ...(await settings()), ...patch };
    await chrome.storage.local.set({ settings: s });
    return s;
  });
  settingsLock = run.catch(() => {});
  return run;
}

// ---------- 로그 ----------
const LOG_FIELDS = [
  "id", "kind", "status", "filename", "video_code", "page_url", "page_title", "media_url", "master_url", "site",
  "quality", "width", "height", "bandwidth", "codecs", "segments_total", "segments_done", "segments_skipped",
  "bytes", "duration_s", "duration_total_s", "reason", "download_id", "error", "tab_id", "incognito", "created",
];

async function log(event, job, extra = {}) {
  const row = { ts: Date.now(), event, job_id: job?.id ?? null };
  for (const f of LOG_FIELDS) if (job && job[f] !== undefined) row[f] = job[f];
  Object.assign(row, extra);
  await db.put("log", row);
}

// ---------- 요청 헤더 보관 ----------
const reqHeaders = new Map();

chrome.webRequest.onSendHeaders.addListener(
  (d) => {
    if (d.tabId < 0) return;
    const h = {};
    for (const x of d.requestHeaders || []) {
      const n = x.name.toLowerCase();
      if (KEEP_HEADERS.includes(n)) h[n] = x.value;
    }
    reqHeaders.set(d.requestId, h);

    // 메모리 누수 방지
    if (reqHeaders.size > 2000) reqHeaders.delete(reqHeaders.keys().next().value);
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"],
);

// ---------- 감지 목록 (탭별, storage.session) ----------
const tabLocks = new Map();
function withTab(tabId, fn) {
  const prev = tabLocks.get(tabId) || Promise.resolve();
  const next = prev.then(async () => {
    const key = `tab:${tabId}`;
    const list = (await chrome.storage.session.get(key))[key] || [];
    const out = await fn(list);
    if (out) await chrome.storage.session.set({ [key]: out });
    refreshBadges();
    return out || list;
  }).catch((e) => console.warn("withTab", e));
  tabLocks.set(tabId, next);
  return next;
}

// ---------- 툴바 상태 표시 ----------
// 검색 중: 메인 프레임 이동부터 로드 완료 후 잠시까지. 서비스 워커가 다시 뜨면 잊어도 됨
const scanning = new Map();
const SCAN_GRACE_MS = 3000;

// 패널을 열기 전까지 남기는 표시(완료·오류). 서비스 워커가 다시 떠도 유지되게 session에 둠
async function flags() {
  return (await chrome.storage.session.get("flags")).flags || { error: false, complete: false };
}
async function setFlags(patch) {
  await chrome.storage.session.set({ flags: { ...(await flags()), ...patch } });
  refreshBadges();
}

let icons = null;
const iconSet = () => (icons ??= toolbarIcons());

let badgeTimer = null;
function refreshBadges() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => applyBadges().catch((e) => console.warn("badge", e)), 200);
}

async function applyBadges() {
  const [tabs, jobs, f, s] = await Promise.all([chrome.tabs.query({}), db.all("jobs"), flags(), settings()]);
  const off = new Set(Object.keys(s).filter((k) => k.startsWith("badge_") && s[k] === false).map((k) => k.slice(6)));
  const set = await iconSet();
  for (const t of tabs) {
    const b = badgeState({
      jobs, detected: await getTabList(t.id), scanning: scanning.has(t.id),
      unseenError: f.error, unseenComplete: f.complete, off,
    });
    const tabId = t.id;
    try {
      await chrome.action.setBadgeText({ tabId, text: b.text });
      if (b.color) {
        await chrome.action.setBadgeBackgroundColor({ tabId, color: b.color });
        await chrome.action.setBadgeTextColor?.({ tabId, color: b.textColor });
      }
      await chrome.action.setIcon({ tabId, imageData: b.grey ? set.grey : set.normal });
    } catch {}
  }
}

async function getTabList(tabId) {
  const key = `tab:${tabId}`;
  return (await chrome.storage.session.get(key))[key] || [];
}

chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;
  clearTimeout(scanning.get(d.tabId));
  scanning.set(d.tabId, null);
  for (const k of dupNotified) if (k.startsWith(`${d.tabId}:`)) dupNotified.delete(k);
  withTab(d.tabId, () => []);
  notifyState("scanning", d.tabId).catch(() => {});
});
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return;
  clearTimeout(scanning.get(d.tabId));
  scanning.set(d.tabId, setTimeout(async () => {
    scanning.delete(d.tabId);
    refreshBadges();
    if (!(await getTabList(d.tabId)).length) notifyState("none", d.tabId).catch(() => {});
  }, SCAN_GRACE_MS));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  clearTimeout(scanning.get(tabId));
  scanning.delete(tabId);
  chrome.storage.session.remove(`tab:${tabId}`);
});

chrome.webRequest.onResponseStarted.addListener(
  (d) => {
    const headers = reqHeaders.get(d.requestId) || {};
    reqHeaders.delete(d.requestId);
    if (d.tabId < 0) return;
    const kind = classifyResponse(d);
    if (!kind || kind === "dash") return;
    onDetected(kind, d, headers).catch((e) => console.warn("detect", e));
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"],
);

chrome.webRequest.onErrorOccurred.addListener((d) => reqHeaders.delete(d.requestId), { urls: ["<all_urls>"] });

async function onDetected(kind, d, headers) {
  const tab = await chrome.tabs.get(d.tabId).catch(() => null);
  const base = {
    tab_id: d.tabId,
    page_url: tab?.url || d.initiator || "",
    page_title: tab?.title || "",
    incognito: !!tab?.incognito,
    headers,
    detected: Date.now(),
  };

  // 감지 시점에 파일목록과 대조함. 이름은 받기 전 기본값(탭 제목)으로 판정함
  base.dup = await dupCheck(base.page_title || "");
  if (base.dup) notifyDup(d.tabId, base.dup).catch(() => {});
  else notifyState("found", d.tabId).catch(() => {});
  queueThumbs(d.tabId);

  if (kind === "direct") {
    const ct = header(d.responseHeaders, "content-type").split(";")[0];
    const ext = extFromUrl(d.url) || ct.split("/")[1] || "mp4";

    // 범위 요청이 여러 번 와도 같은 URL은 하나만 둠
    const urlKey = d.url.replace(/[?&](range|bytes)=[^&]*/gi, "");
    await withTab(d.tabId, (list) => {
      if (list.some((e) => e.url_key === urlKey)) return null;
      return [...list, { ...base, id: crypto.randomUUID(), kind: "direct", url: d.url, url_key: urlKey, size: directSize(d.responseHeaders), content_type: ct, ext }];
    });
    return;
  }

  // HLS: 이미 알려진 variant이면 무시
  const known = await getTabList(d.tabId);
  if (known.some((e) => e.url === d.url || e.variants?.some((v) => v.url === d.url))) return;

  let text = "";
  try { text = await fetchText(d.url, headers); } catch (e) { console.warn("playlist fetch", e); }

  if (text && isMaster(text)) {
    const variants = parseMaster(text, d.url);
    await withTab(d.tabId, (list) => {
      if (list.some((e) => e.url === d.url)) return null;
      const urls = new Set(variants.map((v) => v.url));

      // master보다 먼저 감지된 media playlist는 지움
      const rest = list.filter((e) => !(e.kind === "hls" && urls.has(e.url)));
      return [...rest, { ...base, id: crypto.randomUUID(), kind: "hls", url: d.url, master_url: d.url, variants }];
    });
    enrichVariants(d.tabId, d.url, variants, headers);
    return;
  }

  const media = text ? parseMedia(text, d.url) : null;
  await withTab(d.tabId, (list) => {
    if (list.some((e) => e.url === d.url || e.variants?.some((v) => v.url === d.url))) return null;
    return [...list, {
      ...base, id: crypto.randomUUID(), kind: "hls", url: d.url, master_url: null,
      variants: [{ url: d.url, width: 0, height: 0, bandwidth: 0, codecs: "", duration: media?.duration ?? 0, live: media?.live ?? false, encryption: media?.encryption ?? "" }],
    }];
  });
}

// master의 variant playlist를 읽어 길이·암호화 방식을 채움(감지 카드의 용량·정보 줄에 씀)
async function enrichVariants(tabId, masterUrl, variants, headers) {
  const info = await Promise.all(variants.map(async (v) => {
    try {
      const m = parseMedia(await fetchText(v.url, headers), v.url);
      return { duration: m.duration, live: m.live, encryption: m.encryption };
    } catch { return null; }
  }));
  if (!info.some(Boolean)) return;
  await withTab(tabId, (list) => {
    const i = list.findIndex((e) => e.url === masterUrl);
    if (i < 0) return null;
    const e = list[i];
    const next = { ...e, variants: e.variants.map((v) => {
      const k = variants.findIndex((x) => x.url === v.url);
      return info[k] ? { ...v, ...info[k] } : v;
    }) };
    return list.map((x, j) => (j === i ? next : x));
  });
}

// ---------- 섬네일 ----------
// 페이지의 video poster(받는 영상과 같은 video 우선), 없으면 og:image를 작게 줄여 data URL로 둠
// 감지할 때마다 바로 하지 않고 탭별로 잠시 모아 한 번에 처리함
const thumbTimers = new Map();
const thumbCache = new Map();
const THUMB_W = 224;
const THUMB_H = 144;

function queueThumbs(tabId) {
  clearTimeout(thumbTimers.get(tabId));
  thumbTimers.set(tabId, setTimeout(() => {
    thumbTimers.delete(tabId);
    attachThumbs(tabId).catch((e) => console.warn("thumb", e));
  }, 1000));
}

async function attachThumbs(tabId) {
  const todo = (await getTabList(tabId)).filter((e) => !e.thumb_tried);
  if (!todo.length) return;
  let page = null;
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        og: document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.content || "",
        videos: [...document.querySelectorAll("video")].map((v) => ({
          src: v.currentSrc || v.src || "", poster: v.poster || "", duration: Number.isFinite(v.duration) ? v.duration : 0,
        })),
      }),
    });
    page = r?.result;
  } catch {}

  const found = new Map();
  for (const e of todo) {
    const v = page?.videos.find((x) => x.src && (x.src === e.url || e.variants?.some((y) => y.url === x.src)))
      ?? (page?.videos.length === 1 ? page.videos[0] : null);
    const src = v?.poster || page?.videos.find((x) => x.poster)?.poster || page?.og || "";
    const poster = src ? await toThumb(src, e.headers) : null;
    found.set(e.id, { poster, duration: e.kind === "direct" ? v?.duration || 0 : 0 });
  }
  await withTab(tabId, (list) => list.map((e) => {
    const f = found.get(e.id);
    if (!f) return e;
    return { ...e, thumb_tried: true, poster: f.poster ?? e.poster ?? null, duration: e.duration || f.duration || 0 };
  }));
}

async function toThumb(url, headers) {
  if (url.startsWith("data:image/")) return url.length < 200_000 ? url : null;
  if (thumbCache.has(url)) return thumbCache.get(url);
  let out = null;
  const rule = await addHeaderRule([hostOf(url)], headers || {});
  try {
    const res = await fetch(url, { credentials: "include" });
    const blob = res.ok ? await res.blob() : null;
    if (blob && blob.type.startsWith("image/") && blob.size < 5 * 1024 * 1024) {
      const bmp = await createImageBitmap(blob);

      // 카드 섬네일 비율(112:72)로 가운데를 잘라 줄임
      const scale = Math.max(THUMB_W / bmp.width, THUMB_H / bmp.height);
      const w = bmp.width * scale;
      const h = bmp.height * scale;
      const c = new OffscreenCanvas(THUMB_W, THUMB_H);
      c.getContext("2d").drawImage(bmp, (THUMB_W - w) / 2, (THUMB_H - h) / 2, w, h);
      const jpg = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.8 })).arrayBuffer());
      let bin = "";
      for (const b of jpg) bin += String.fromCharCode(b);
      out = `data:image/jpeg;base64,${btoa(bin)}`;
    }
  } catch {} finally { await removeRule(rule); }
  thumbCache.set(url, out);
  if (thumbCache.size > 100) thumbCache.delete(thumbCache.keys().next().value);
  return out;
}

// ---------- DNR 헤더 재현 (VDH 동작 분석 참고: 금지 헤더는 세션 규칙으로 주입) ----------
// 동시에 여러 규칙을 만들 때 ID가 겹치지 않게 메모리 카운터를 씀. 시작 값은 남아 있는 세션 규칙의 최댓값
let ruleSeq = 0;
let ruleInit = null;
async function nextRuleId() {
  ruleInit ??= chrome.declarativeNetRequest.getSessionRules().then((rules) => {
    ruleSeq = Math.max(1000, ...rules.map((r) => r.id));
  });
  await ruleInit;
  return ++ruleSeq;
}

async function addHeaderRule(hosts, headers) {
  const set = [];
  if (headers.referer) set.push({ header: "referer", operation: "set", value: headers.referer });
  if (headers.origin) set.push({ header: "origin", operation: "set", value: headers.origin });
  if (headers.cookie) set.push({ header: "cookie", operation: "set", value: headers.cookie });
  if (headers.authorization) set.push({ header: "authorization", operation: "set", value: headers.authorization });
  if (!set.length || !hosts.length) return null;
  const id = await nextRuleId();
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [{
      id,
      priority: 1,
      action: { type: "modifyHeaders", requestHeaders: set },
      condition: { requestDomains: [...new Set(hosts)], tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ["xmlhttprequest", "other", "media"] },
    }],
  });
  return id;
}

async function removeRule(id) {
  if (id) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {});
}

const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };

async function fetchText(url, headers) {
  const rule = await addHeaderRule([hostOf(url)], headers || {});
  try {
    let last;
    for (let n = 0; n < 5; n++) {
      try {
        const res = await fetch(url, { credentials: "include", cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      } catch (e) { last = e; await new Promise((r) => setTimeout(r, 500 * (n + 1))); }
    }
    throw last;
  } finally { await removeRule(rule); }
}

// ---------- offscreen ----------
let creating = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (ctx.length) return;
  creating ??= chrome.offscreen.createDocument({
    url: "src/offscreen/offscreen.html",
    reasons: ["WORKERS"],
    justification: "HLS 세그먼트 수집·결합 Worker 실행",
  }).finally(() => { creating = null; });
  await creating;
}

async function toOffscreen(msg) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: "offscreen", ...msg });
}

// ---------- 중복 판정 ----------
async function dupCheck(filename, exceptJobId) {
  const code = normCode(extractCode(filename));
  if (!code) return null;
  // 코드 포함 판정이라 인덱스 일치 조회 대신 전체를 훑음
  const entries = (await db.all("files")).filter((e) => codeMatches(code, e.code));
  if (entries.length) {

    // 보여 줄 항목 우선순위: 파일명 같음 > 코드 같음 > 코드 포함
    const same = entries.find((e) => e.filename && normName(e.filename) === normName(filename));
    const exact = entries.find((e) => e.code === code);
    const hit = same ?? exact ?? entries[0];
    return { code, kind: classify(filename, hit), label: LABELS.dup, match: hit.filename ?? hit.code };
  }
  const jobs = await db.all("jobs");
  const active = jobs.find((j) => j.id !== exceptJobId && j.video_code === code && !FINAL.has(j.status));
  if (active) return { code, kind: "queued", label: "[대기중]", match: active.filename };
  return null;
}

// ---------- 큐 ----------
const progress = new Map();
const active = new Set();

async function enqueue({ tabId, entryId, variantUrl, filename, force }) {
  const list = await getTabList(tabId);
  const e = list.find((x) => x.id === entryId);
  if (!e) return { error: "감지 항목 없음" };
  const variant = e.variants?.find((v) => v.url === variantUrl) || e.variants?.[0];
  const raw = filename || e.page_title || "video";

  // 직접 파일은 확장자를 붙이고, HLS는 결과 확장자가 수집 후 정해지므로 확장자 없이 보관함
  const name = e.kind === "direct" ? withExt(raw, e.ext) : sanitize(stripMediaExt(raw));
  const job = {
    id: crypto.randomUUID(),
    kind: e.kind,
    status: "queued",
    filename: name,
    video_code: normCode(extractCode(name)),
    page_url: e.page_url,
    page_title: e.page_title,
    site: hostOf(e.page_url),
    media_url: e.kind === "hls" ? variant.url : e.url,
    master_url: e.master_url,
    quality: variant?.height ? `${variant.height}p` : "",
    width: variant?.width ?? 0,
    height: variant?.height ?? 0,
    bandwidth: variant?.bandwidth ?? 0,
    codecs: variant?.codecs ?? "",
    headers: e.headers,
    size: e.size ?? 0,
    poster: e.poster ?? null,
    duration_total_s: e.duration ?? variant?.duration ?? 0,
    tab_id: tabId,
    incognito: e.incognito,
    created: Date.now(),
    updated: Date.now(),
  };

  // force: 사용자가 중복을 알고 "그래도 받기"를 고른 경우. block_dup을 끄면 파일목록 중복은 막지 않음
  const dup = await dupCheck(job.filename);
  const allow = dup?.kind === "dup" && (force || !(await settings()).block_dup);
  if (dup && !allow) {
    await log("blocked", { ...job, status: "blocked" }, { reason: `${dup.label} ${dup.match}` });
    return { blocked: dup };
  }
  await db.put("jobs", job);
  await log("queued", job);
  refreshBadges();
  pump();
  return { job };
}

function stripMediaExt(name) {
  return String(name).replace(/\.(mp4|ts|m3u8|mkv|webm)$/i, "");
}

let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    const s = await settings();
    const jobs = (await db.all("jobs")).filter((j) => j.status === "queued").sort((a, b) => a.created - b.created);
    for (const j of jobs) {
      if (active.size >= s.max_concurrent_downloads) break;
      active.add(j.id);
      startJob(j).catch(async (e) => {
        await endJob(j.id, "failed", { reason: "other_failure", error: String(e?.message ?? e) });
      });
    }
  } finally { pumping = false; }
}

async function updateJob(id, patch) {
  const j = await db.get("jobs", id);
  if (!j) return null;
  const n = { ...j, ...patch, updated: Date.now() };
  await db.put("jobs", n);
  if (patch.status && patch.status !== j.status) refreshBadges();
  return n;
}

async function startJob(job) {
  job = await updateJob(job.id, { status: "downloading", started: Date.now() });
  await log(job.resumed ? "resumed" : "started", job);
  notifyState("downloading", job.tab_id, job.filename).catch(() => {});
  progress.set(job.id, { status: "downloading", percent: 0 });

  if (job.kind === "direct") return startDirect(job);

  // master만 있으면 화질을 고름
  if (job.media_url === job.master_url) {
    const text = await fetchText(job.media_url, job.headers);
    if (isMaster(text)) {
      const v = pickVariant(parseMaster(text, job.media_url), (await settings()).preferred_quality);
      job = await updateJob(job.id, { media_url: v.url, quality: v.height ? `${v.height}p` : "", width: v.width, height: v.height, bandwidth: v.bandwidth });
    }
  }

  // 세그먼트·키 호스트 전체에 헤더 규칙을 걸기 위해 playlist를 먼저 읽음
  const text = await fetchText(job.media_url, job.headers);
  const pl = parseMedia(text, job.media_url);
  const hosts = new Set([hostOf(job.media_url)]);
  for (const s of pl.segments) {
    hosts.add(hostOf(s.url));
    if (s.key?.uri) hosts.add(hostOf(s.key.uri));
    if (s.map?.uri) hosts.add(hostOf(s.map.uri));
  }
  const rule = await addHeaderRule([...hosts].filter(Boolean), job.headers || {});
  job = await updateJob(job.id, { rule_id: rule });
  await toOffscreen({ type: "start", job: { id: job.id, media_url: job.media_url, save_format: (await settings()).save_format } });
}

async function startDirect(job) {
  const rule = await addHeaderRule([hostOf(job.media_url)], job.headers || {});
  const s = await settings();
  let downloadId = null;

  // 이어 받기: 중단된 다운로드를 재개할 수 있으면 재개함
  if (job.download_id) {
    const [d] = await chrome.downloads.search({ id: job.download_id });
    if (d && (d.state === "interrupted" || d.paused) && d.canResume) {
      await chrome.downloads.resume(d.id);
      downloadId = d.id;
    }
  }
  if (downloadId == null) {
    pendingNames.set(job.media_url, joinDir(s.download_directory, job.filename));
    downloadId = await chrome.downloads.download({
      url: job.media_url,
      filename: joinDir(s.download_directory, job.filename),
      conflictAction: "uniquify",
      saveAs: false,
    });
  }
  await updateJob(job.id, { download_id: downloadId, rule_id: rule, saving: true });
}

// Worker 메시지 처리
async function onWorker(m) {
  if (m.type === "progress") {
    progress.set(m.id, m);
    if (m.status === "finalizing") await updateJob(m.id, { status: "finalizing" });
    return;
  }
  if (m.type !== "done") return;
  const job = await db.get("jobs", m.id);
  if (!job) return;
  await removeRule(job.rule_id);
  const stats = {
    segments_total: m.segments_total, segments_done: m.segments_done, segments_skipped: m.segments_skipped,
    bytes: m.bytes, duration_s: m.duration_s, duration_total_s: m.duration_total_s, error: m.error || m.convert_error,
  };

  if (m.reason === "end_of_file") {
    const s = await settings();
    const filename = joinDir(s.download_directory, `${job.filename}.${m.ext}`);
    const { url, error } = await toOffscreen({ type: "url", id: job.id, name: m.out });
    if (error) return endJob(job.id, "failed", { ...stats, reason: "other_failure", error });
    await updateJob(job.id, { ...stats, status: "finalizing", saving: true, ext: m.ext, out_bytes: m.out_bytes });
    pendingNames.set(url, filename);
    const downloadId = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
    await updateJob(job.id, { download_id: downloadId });
    return;
  }

  // 일시정지는 Worker를 멈춘 것이라 받은 세그먼트를 그대로 두고 슬롯만 비움. 재개하면 이어 받음
  if (m.reason === "user_abort" && job.pausing) {
    const pct = m.segments_total ? (m.segments_done / m.segments_total) * 100 : progress.get(job.id)?.percent ?? 0;
    await updateJob(job.id, { ...stats, status: "paused", pausing: false, paused_percent: pct });
    await log("paused", job);
    active.delete(job.id);
    progress.delete(job.id);
    pump();
    return;
  }
  const status = m.reason === "user_abort" ? "cancelled" : m.reason === "percentage_incomplete" ? "incomplete" : "failed";
  await endJob(job.id, status, { ...stats, reason: m.reason });
}

async function endJob(id, status, patch = {}) {
  const cur = await db.get("jobs", id);

  // 취소 버튼과 downloads 이벤트가 겹쳐 두 번 끝나는 것을 막음
  if (cur && FINAL.has(cur.status)) { active.delete(id); return; }
  const job = await updateJob(id, { ...patch, status, saving: false, ended: Date.now() });
  active.delete(id);
  progress.delete(id);
  if (!job) { pump(); return; }
  await removeRule(job.rule_id);
  const ev = { completed: "completed", cancelled: "cancelled", incomplete: "incomplete", interrupted: "interrupted" }[status] || "failed";
  await log(ev, job);
  if (status === "completed") await setFlags({ complete: true });
  else if (status !== "cancelled") await setFlags({ error: true });
  notifyEnd(job).catch((e) => console.warn("notify", e));

  if (status === "completed") {
    // 완료 파일을 파일목록에 자동 추가(설정 > 다운로드 > 마치면 파일목록에 추가)
    if ((await settings()).auto_add_files) {
      const base = (job.saved_name || job.filename).split(/[\\/]/).pop();
      await db.put("files", { key: db.fileKey(job.video_code, base), code: job.video_code, filename: base, source: "download", added: Date.now() });
    }
    if (job.kind === "hls") await toOffscreen({ type: "cleanup", id }).catch(() => {});
  }
  pump();
}

// ---------- downloads ----------
const pendingNames = new Map();

// 저장 파일명 강제 (VDH 동작 분석 참고: onDeterminingFilename 사용)
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const name = pendingNames.get(item.url);
  if (name) { pendingNames.delete(item.url); suggest({ filename: name, conflictAction: "uniquify" }); return; }
  suggest();
});

chrome.downloads.onChanged.addListener(async (d) => {
  if (!d.state && !d.filename && !d.error) return;
  const find = async () => (await db.all("jobs")).find((j) => j.download_id === d.id && j.saving);
  let job = await find();

  // download() 결과로 download_id를 저장하기 전에 이벤트가 먼저 올 수 있음
  if (!job) { await new Promise((r) => setTimeout(r, 500)); job = await find(); }
  if (!job) return;
  if (d.filename?.current) await updateJob(job.id, { saved_name: d.filename.current });
  if (d.state?.current === "complete") {
    const [item] = await chrome.downloads.search({ id: d.id });
    await endJob(job.id, "completed", { reason: "end_of_file", bytes: item?.fileSize || job.bytes, saved_name: item?.filename || job.saved_name });
  } else if (d.state?.current === "interrupted") {
    const err = d.error?.current || "INTERRUPTED";
    const status = err === "USER_CANCELED" ? "cancelled" : "interrupted";
    await endJob(job.id, status, { reason: status === "cancelled" ? "user_abort" : "other_failure", error: err });
  }
});

// 직접 다운로드 진행률은 조회 시 계산함
async function directProgress(job) {
  if (!job.download_id) return null;
  const [d] = await chrome.downloads.search({ id: job.download_id });
  if (!d) return null;
  const total = d.totalBytes > 0 ? d.totalBytes : job.size;
  return { status: job.status, percent: total ? (d.bytesReceived / total) * 100 : 0, fetched_bytes_count: d.bytesReceived };
}

// ---------- 데스크톱 알림 ----------
const LOG_URL = "src/pages/log.html";
const fileOf = (j) => String(j.saved_name || j.filename || "").split(/[\\/]/).pop();
const mb = (n) => (n ? ` · ${n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + " GB" : (n / 1024 ** 2).toFixed(1) + " MB"}` : "");

async function notifyEnd(job) {
  const s = await settings();
  if (job.status === "completed" && s.notify_complete) {
    await chrome.notifications.create(`fdh:done:${job.id}`, {
      type: "basic", iconUrl: chrome.runtime.getURL(NOTIFY_ICON), title: "받기 완료", message: fileOf(job) + mb(job.bytes),
      buttons: [{ title: "폴더 열기" }, { title: "닫기" }],
    });
  } else if (["failed", "incomplete", "interrupted"].includes(job.status) && s.notify_error) {
    await chrome.notifications.create(`fdh:fail:${job.id}`, {
      type: "basic", iconUrl: chrome.runtime.getURL(NOTIFY_ICON), title: "받기 실패", message: `${fileOf(job)} · ${job.error || job.reason || job.status}`,
      buttons: [{ title: "다시 시도" }, { title: "로그 보기" }],
    });
  }
}

// 같은 탭에서 같은 알림은 한 번만 보냄. 페이지를 옮기면 다시 알림
const dupNotified = new Set();
async function notifyDup(tabId, dup) {
  const key = `${tabId}:${dup.code}`;
  if (dupNotified.has(key) || !(await settings()).notify_dup) return;
  dupNotified.add(key);
  await chrome.notifications.create(`fdh:dup:${key}`, {
    type: "basic", iconUrl: chrome.runtime.getURL(NOTIFY_ICON), title: "이미 받은 영상", message: `${dup.code} · 파일목록에 ${dup.match} 있음`,
  });
}

// 검색 중·검색 완료·검색 종료·다운 알림(기본 끔)
const STATE_TEXT = {
  scanning: ["영상 찾는 중", "페이지에서 영상을 찾는 중"],
  found: ["영상 찾음", "받을 수 있는 영상이 있음"],
  none: ["영상 없음", "이 페이지에서 영상을 찾지 못함"],
  downloading: ["받기 시작", ""],
};
async function notifyState(state, tabId, detail = "") {
  const key = `${tabId}:@${state}`;
  if (dupNotified.has(key) || !(await settings())[`notify_${state}`]) return;
  if (state !== "downloading") dupNotified.add(key);
  const [title, msg] = STATE_TEXT[state];
  await chrome.notifications.create(`fdh:${state}:${tabId}:${Date.now()}`, {
    type: "basic", iconUrl: chrome.runtime.getURL(NOTIFY_ICON), title, message: detail || msg,
  });
}

chrome.notifications.onButtonClicked.addListener(async (nid, i) => {
  const [, kind, id] = nid.split(":");
  chrome.notifications.clear(nid);
  if (kind === "done" && i === 0) {
    const job = await db.get("jobs", id);
    if (job?.download_id) chrome.downloads.show(job.download_id);
  } else if (kind === "fail") {
    if (i === 0) await resumeJobs([id]);
    else chrome.tabs.create({ url: chrome.runtime.getURL(LOG_URL) });
  }
});

// ---------- 단축키 ----------
// 받기: 이 탭의 첫 감지 항목을 기본 이름(탭 제목)·기본 화질로 받음. 중복이면 받지 않음
chrome.commands.onCommand.addListener(async (cmd, tab) => {
  await ready;
  if (cmd === "open-log") { chrome.tabs.create({ url: chrome.runtime.getURL(LOG_URL) }); return; }
  if (cmd !== "download" || !tab?.id) return;
  const s = await settings();
  const [e] = await getTabList(tab.id);
  if (!e) return;
  const v = e.variants?.length ? pickVariant(e.variants, s.preferred_quality) : null;
  const { name } = await suggestName(tab.id);
  await enqueue({ tabId: tab.id, entryId: e.id, variantUrl: v?.url, filename: name || tab.title || e.page_title || "video" });
});

// ---------- 스마트 네이밍 ----------
// 탭 주소에 맞는 규칙으로 이름을 만듦. 페이지에 주입할 수 없으면 탭 제목만 씀
async function suggestName(tabId, override) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return { name: "" };
  const s = override ? { ...(await settings()), ...override } : await settings();
  const r = resolveNaming(s, tab.url || "");
  let info = { doc: tab.title || "", video: "", selector: "" };
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: pageInfo, args: [r.selector] });
    if (res?.result) info = { ...res.result, doc: res.result.doc || info.doc };
  } catch {}
  let hostname = "";
  try { hostname = new URL(tab.url).hostname; } catch {}
  return { name: buildName(r, { ...info, hostname }), url: tab.url, rule: r.rule?.site ?? null, ...info };
}

// ---------- 작업 제어 ----------
async function abortJob(id) {
  const job = await db.get("jobs", id);
  if (!job) return;
  if (job.status === "queued") return endJob(id, "cancelled", { reason: "user_abort" });
  if (job.status === "paused") {
    if (job.download_id && job.saving) await chrome.downloads.cancel(job.download_id).catch(() => {});
    return endJob(id, "cancelled", { reason: "user_abort" });
  }
  if (job.download_id && job.saving) await chrome.downloads.cancel(job.download_id).catch(() => {});
  if (job.kind === "hls" && !job.saving) await toOffscreen({ type: "abort", id }).catch(() => {});
  if (job.kind === "direct" || job.saving) await endJob(id, "cancelled", { reason: "user_abort" });
}

async function resumeJobs(ids) {
  await setFlags({ error: false });
  const out = { resumed: [], blocked: [] };
  for (const id of ids) {
    const job = await db.get("jobs", id);
    if (!job || !(FINAL.has(job.status) || job.status === "paused") || job.status === "completed") continue;
    const dup = await dupCheck(job.filename, id);
    if (dup) { out.blocked.push({ id, ...dup }); await log("blocked", job, { reason: `${dup.label} ${dup.match}` }); continue; }
    await updateJob(id, { status: "queued", resumed: true, saving: false, reason: null, error: null, created: Date.now() });
    out.resumed.push(id);
  }
  pump();
  return out;
}

async function restartJobs(ids, force = false) {
  await setFlags({ error: false });
  const out = { restarted: [], blocked: [] };
  for (const id of ids) {
    const job = await db.get("jobs", id);
    if (!job || !FINAL.has(job.status)) continue;
    const dup = await dupCheck(job.filename, id);

    // 완료 항목 재다운로드는 사용자가 고른 것이라 파일목록 중복을 막지 않음
    if (dup && !(force && dup.kind === "dup")) { out.blocked.push({ id, ...dup }); await log("blocked", job, { reason: `${dup.label} ${dup.match}` }); continue; }
    await db.delByIndex("segments", "job_id", id);
    if (job.kind === "hls") await toOffscreen({ type: "cleanup", id }).catch(() => {});
    await updateJob(id, {
      status: "queued", resumed: false, saving: false, download_id: null, reason: null, error: null,
      segments_done: 0, segments_skipped: 0, bytes: 0, duration_s: 0, created: Date.now(),
    });
    await log("restarted", job);
    out.restarted.push(id);
  }
  pump();
  return out;
}

async function pauseJob(id) {
  const job = await db.get("jobs", id);
  if (!job || job.status !== "downloading") return;
  if (job.kind === "direct" || job.saving) {
    if (job.download_id) await chrome.downloads.pause(job.download_id).catch(() => {});
    const p = await directProgress(job);
    await updateJob(id, { status: "paused", paused_percent: p?.percent ?? 0, bytes: p?.fetched_bytes_count ?? job.bytes });
    await log("paused", job);
    active.delete(id);
    pump();
    return;
  }
  await updateJob(id, { pausing: true });
  await toOffscreen({ type: "abort", id }).catch(() => {});
}

// 파일 삭제: 저장된 파일(또는 받다 만 데이터)을 지우고 패널 목록에서 뺌. 로그와 파일목록은 남김
async function deleteJobFile(id) {
  const job = await db.get("jobs", id);
  if (!job) return { ok: false };
  if (!FINAL.has(job.status)) await abortJob(id);
  if (job.download_id) {
    await chrome.downloads.removeFile(job.download_id).catch(() => {});
    await chrome.downloads.erase({ id: job.download_id }).catch(() => {});
  }
  await db.delByIndex("segments", "job_id", id);
  if (job.kind === "hls") await toOffscreen({ type: "cleanup", id }).catch(() => {});
  await updateJob(id, { hidden: true, file_deleted: true });
  await log("file_deleted", job);
  return { ok: true };
}

async function showJobFile(id) {
  const job = await db.get("jobs", id);
  if (job?.download_id) chrome.downloads.show(job.download_id);
}

// 로그·끝난 작업과 임시 파일을 지움. 받는 중·대기·일시정지 작업, 파일목록, 설정은 남김
async function clearHistory() {
  const keep = new Set(["queued", "downloading", "finalizing", "paused"]);
  const jobs = await db.all("jobs");
  let n = 0;
  for (const j of jobs) {
    if (keep.has(j.status)) continue;
    await db.delByIndex("segments", "job_id", j.id);
    if (j.kind === "hls") await toOffscreen({ type: "cleanup", id: j.id }).catch(() => {});
    await db.del("jobs", j.id);
    n++;
  }
  await db.clear("log");
  refreshBadges();
  return { removed: n };
}

// ---------- 시작 시 복구 ----------
async function recover() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  const jobs = await db.all("jobs");
  for (const j of jobs) {
    if (j.status !== "downloading" && j.status !== "finalizing") continue;
    if (j.kind === "direct" || j.saving) {
      const [d] = j.download_id ? await chrome.downloads.search({ id: j.download_id }) : [];
      if (d?.state === "in_progress") { active.add(j.id); continue; }
      if (d?.state === "complete") { await endJob(j.id, "completed", { reason: "end_of_file", saved_name: d.filename }); continue; }
      await endJob(j.id, "interrupted", { reason: "other_failure", error: "브라우저 종료 등으로 중단" });
      continue;
    }

    // offscreen이 살아 있으면 Worker가 계속 수집 중임
    if (ctx.length) active.add(j.id);
    else await endJob(j.id, "interrupted", { reason: "other_failure", error: "브라우저 종료 등으로 중단" });
  }
  pump();
}
const ready = recover().catch((e) => console.warn("recover", e));

// ---------- 패널 형태 ----------
settings().then((s) => applyPanelMode(s.panel_mode)).catch((e) => console.warn("panel mode", e));

// 툴바 클릭은 팝업이 꺼진 윈도우형·플로팅에서만 여기로 옴
chrome.action.onClicked.addListener(async (tab) => {
  const { panel_mode } = await settings();
  if (panel_mode === "floating") await toggleFloating(tab.id);
  else await openPanelWindow(tab.id);
});

// ---------- 메시지 ----------
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.target === "offscreen") return;
  (async () => {
    await ready;
    switch (m.type) {
      case "worker": await onWorker(m.msg); return { ok: true };
      case "detected": {
        const list = await getTabList(m.tabId);
        const s = await settings();
        return { list, preferred_quality: s.preferred_quality, scanning: scanning.has(m.tabId) };
      }
      case "dupcheck": return { dup: await dupCheck(m.filename) };
      case "naming:suggest": return suggestName(m.tabId, m.settings);
      case "enqueue": return enqueue(m);
      case "remove-detected":
        await withTab(m.tabId, (list) => list.filter((e) => e.id !== m.entryId));
        return { ok: true };
      case "jobs": {
        const jobs = (await db.all("jobs")).sort((a, b) => b.created - a.created);
        const out = [];
        for (const j of jobs) {
          const p = j.kind === "direct" && j.status === "downloading" ? await directProgress(j) : progress.get(j.id);
          out.push({ ...j, headers: undefined, progress: p || null });
        }
        return { jobs: out };
      }
      case "abort": await abortJob(m.id); return { ok: true };
      case "pause": await pauseJob(m.id); return { ok: true };
      case "delete-file": return deleteJobFile(m.id);
      case "show": await showJobFile(m.id); return { ok: true };
      case "hide": await updateJob(m.id, { hidden: true }); return { ok: true };
      case "history:clear": return clearHistory();
      case "settings:reset":
        await (settingsLock = settingsLock.then(() => chrome.storage.local.set({ settings: DEFAULT_SETTINGS })));
        await applyPanelMode(DEFAULT_SETTINGS.panel_mode);
        refreshBadges();
        return DEFAULT_SETTINGS;
      case "panel:opened": await setFlags({ error: false, complete: false }); return { ok: true };
      // 창 전환: 사이드바·박스형은 사용자 동작이 필요해 패널 페이지가 직접 엶
      case "panel:open":
        if (!PANEL_MODES.includes(m.mode)) return { error: "bad mode" };
        if (m.mode === "window") await openPanelWindow(m.tabId);
        else if (m.mode === "floating") await toggleFloating(m.tabId);
        return { ok: true };
      case "resume": return resumeJobs(m.ids);
      case "restart": return restartJobs(m.ids, m.force);
      case "settings:get": return settings();
      case "settings:set": {
        const s = await saveSettings(m.patch);
        if ("panel_mode" in m.patch) await applyPanelMode(s.panel_mode);
        pump();
        refreshBadges();
        return s;
      }
    }
    return { error: "unknown message" };
  })().then(reply, (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get("settings").then(({ settings: s }) => {
    if (!s) chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  });
});
