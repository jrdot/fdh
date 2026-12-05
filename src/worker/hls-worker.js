// HLS 수집 Worker. offscreen 문서 안에서 module Worker로 실행됨
// 경험값·흐름은 VDH 동작 분석 참고(병렬 4, 재시도, skip 35% 중단, 95% 미완료 판정). 구현은 새로 작성함
import { parseMedia, ivFor } from "../lib/m3u8.js";
import * as db from "../lib/db.js";
import { remux, FORMATS } from "./remux.js";

const PARALLEL = 4;
const SEG_RETRIES = 4;
const PLAYLIST_RETRIES = 5;
const READ_TIMEOUT_MS = 30000;
const MAX_SKIP_RATIO = 0.35;
const COMPLETE_DURATION_RATIO = 0.95;
const PROGRESS_MS = 500;

const running = new Map();

class HttpError extends Error {
  constructor(status, url) { super(`HTTP ${status} ${url}`); this.status = status; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 응답 본문을 읽는 동안 READ_TIMEOUT_MS 넘게 데이터가 없으면 중단함
async function fetchBytes(url, { signal, range } = {}) {
  const ac = new AbortController();
  const onAbort = () => ac.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  let timer = setTimeout(() => ac.abort(new Error("timeout")), READ_TIMEOUT_MS);
  try {
    const headers = range ? { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` } : undefined;
    const res = await fetch(url, { signal: ac.signal, credentials: "include", headers, cache: "no-store" });
    if (!res.ok) throw new HttpError(res.status, url);
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      clearTimeout(timer);
      timer = setTimeout(() => ac.abort(new Error("timeout")), READ_TIMEOUT_MS);
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    const out = new Uint8Array(size);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function withRetry(times, fn, signal, onThrottle) {
  let last;
  for (let n = 0; n <= times; n++) {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    try { return await fn(); } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
      if (e instanceof HttpError && e.status === 429) onThrottle?.();

      // 404·403 등 회복 가능성이 낮은 4xx도 재시도하되 간격을 늘림
      await sleep(500 * (n + 1));
    }
  }
  throw last;
}

async function jobDir(id, create = true) {
  const root = await navigator.storage.getDirectory();
  const jobs = await root.getDirectoryHandle("jobs", { create: true });
  return jobs.getDirectoryHandle(id, { create });
}

async function writeFile(dir, name, bytes) {
  const fh = await dir.getFileHandle(name, { create: true });
  const h = await fh.createSyncAccessHandle();
  try { h.truncate(0); h.write(bytes, { at: 0 }); h.flush(); } finally { h.close(); }
}

async function fileSize(dir, name) {
  try { return (await (await dir.getFileHandle(name)).getFile()).size; } catch { return -1; }
}

async function decrypt(bytes, keyBytes, iv) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CBC" }, false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, key, bytes));
}

async function run(job) {
  const ac = new AbortController();
  const state = { ac, parallel: PARALLEL };
  running.set(job.id, state);
  const post = (m) => self.postMessage({ id: job.id, ...m });
  const signal = ac.signal;

  let playlist;
  try {
    const text = new TextDecoder().decode(await withRetry(PLAYLIST_RETRIES, () => fetchBytes(job.media_url, { signal }), signal));
    playlist = parseMedia(text, job.media_url);
  } catch (e) {
    return finish(job, post, signal.aborted ? "user_abort" : failReason(e), { error: String(e?.message ?? e) });
  }

  const segs = playlist.segments;
  if (!segs.length) return finish(job, post, "other_failure", { error: "세그먼트 없음" });

  const dir = await jobDir(job.id);
  const doneRows = await db.byIndex("segments", "job_id", job.id);
  const done = new Map(doneRows.filter((r) => r.ok).map((r) => [r.index, r]));

  // 기록은 있는데 OPFS 파일이 없거나 크기가 다르면 다시 받음
  for (const [i, r] of done) {
    if ((await fileSize(dir, String(i))) !== r.bytes) done.delete(i);
  }

  const total = segs.length;
  const totalDuration = playlist.duration;
  let fetchedBytes = [...done.values()].reduce((t, r) => t + r.bytes, 0);
  let doneDuration = [...done.keys()].reduce((t, i) => t + (segs[i]?.duration ?? 0), 0);
  const skipped = new Set();
  const keyCache = new Map();
  let initBytes = null;

  await db.put("jobs", { ...(await db.get("jobs", job.id)), segments_total: total, duration_total_s: totalDuration, fmp4: playlist.fmp4, live: playlist.live, updated: Date.now() });

  const progress = () => post({
    type: "progress",
    status: "downloading",
    percent: totalDuration ? Math.min(100, (doneDuration / totalDuration) * 100) : (done.size / total) * 100,
    fetched_bytes_count: fetchedBytes,
    output_duration_s: doneDuration,
    segments_done: done.size,
    segments_total: total,
    segments_skipped: skipped.size,
  });
  const timer = setInterval(progress, PROGRESS_MS);
  progress();

  const getKey = async (key) => {
    if (!keyCache.has(key.uri)) keyCache.set(key.uri, withRetry(SEG_RETRIES, () => fetchBytes(key.uri, { signal }), signal));
    return keyCache.get(key.uri);
  };

  const queue = segs.map((_, i) => i).filter((i) => !done.has(i));
  let abortReason = null;

  const workerLoop = async (slot) => {
    while (queue.length && !abortReason) {

      // 429를 받으면 병렬 수를 1로 줄임
      if (slot >= state.parallel) { await sleep(200); continue; }
      const i = queue.shift();
      const s = segs[i];
      try {
        let bytes = await withRetry(SEG_RETRIES, () => fetchBytes(s.url, { signal, range: s.byterange }), signal, () => { state.parallel = 1; });
        if (s.key && s.key.method === "AES-128") bytes = await decrypt(bytes, await getKey(s.key), ivFor(s.key, s.seq));
        else if (s.key) throw new Error(`지원하지 않는 암호화: ${s.key.method}`);
        await writeFile(dir, String(i), bytes);
        await db.put("segments", { job_id: job.id, index: i, ok: true, bytes: bytes.length });
        done.set(i, { bytes: bytes.length });
        fetchedBytes += bytes.length;
        doneDuration += s.duration;
      } catch (e) {
        if (signal.aborted) { abortReason = "user_abort"; return; }
        if (/지원하지 않는 암호화/.test(e.message)) { abortReason = "other_failure"; state.error = e.message; return; }
        skipped.add(i);
        state.error = String(e?.message ?? e);
        if (skipped.size / total > MAX_SKIP_RATIO) { abortReason = failReason(e); return; }
      }
    }
  };

  await Promise.all(Array.from({ length: PARALLEL }, (_, k) => workerLoop(k)));
  clearInterval(timer);
  progress();

  const stats = { segments_total: total, segments_done: done.size, segments_skipped: skipped.size, bytes: fetchedBytes, duration_s: doneDuration, duration_total_s: totalDuration };
  if (abortReason) return finish(job, post, abortReason, { ...stats, error: state.error });

  const ratio = totalDuration ? doneDuration / totalDuration : done.size / total;
  if (ratio < COMPLETE_DURATION_RATIO) return finish(job, post, "percentage_incomplete", { ...stats, error: state.error });

  // 결합
  post({ type: "progress", status: "finalizing", percent: 100, fetched_bytes_count: fetchedBytes, output_duration_s: doneDuration });
  try {
    const map = segs.find((s) => s.map)?.map;
    if (map) initBytes = await withRetry(SEG_RETRIES, () => fetchBytes(map.uri, { signal, range: map.byterange }), signal);
    const ext = playlist.fmp4 ? "mp4" : "ts";
    const outName = `out.${ext}`;
    const fh = await dir.getFileHandle(outName, { create: true });
    const h = await fh.createSyncAccessHandle();
    let at = 0;
    try {
      h.truncate(0);
      if (initBytes) { h.write(initBytes, { at }); at += initBytes.length; }
      for (let i = 0; i < total; i++) {
        if (!done.has(i)) continue;
        const buf = new Uint8Array(await (await (await dir.getFileHandle(String(i))).getFile()).arrayBuffer());
        h.write(buf, { at });
        at += buf.length;
      }
      h.flush();
    } finally { h.close(); }
    const conv = playlist.fmp4 ? null : await convert(job, dir, outName, doneDuration, post, { fetched_bytes_count: fetchedBytes, output_duration_s: doneDuration });
    if (conv?.out) return finish(job, post, "end_of_file", { ...stats, ext: conv.ext, out: conv.out, out_bytes: conv.bytes, error: skipped.size ? state.error : undefined });
    return finish(job, post, "end_of_file", { ...stats, ext, out: outName, out_bytes: at, error: skipped.size ? state.error : undefined, convert_error: conv?.error });
  } catch (e) {
    return finish(job, post, signal.aborted ? "user_abort" : "other_failure", { ...stats, error: String(e?.message ?? e) });
  }
}

// 저장 형식이 MP4·MKV·MOV면 결합한 TS를 컨테이너만 바꿔 다시 씀. 실패하면 TS를 그대로 둠(설정 설명: 바꿀 수 없으면 원본 형식)
async function convert(job, dir, tsName, duration, post, base) {
  const fmt = job.save_format;
  if (!FORMATS[fmt]) return null;
  const outName = `out.${fmt}`;
  const input = await (await dir.getFileHandle(tsName)).getFile();
  const h = await (await dir.getFileHandle(outName, { create: true })).createSyncAccessHandle();
  let size = 0;
  try {
    h.truncate(0);
    let last = 0;
    await remux(input, fmt, (pos, bytes) => {
      h.write(bytes, { at: pos });
      size = Math.max(size, pos + bytes.length);
    }, (sec) => {
      const now = Date.now();
      if (now - last < PROGRESS_MS) return;
      last = now;
      post({ type: "progress", status: "finalizing", percent: 100, converting: fmt, convert_percent: duration ? Math.min(100, (sec / duration) * 100) : 0, ...base });
    });
    h.flush();
  } catch (e) {
    h.close();
    await dir.removeEntry(outName).catch(() => {});
    return { error: `${fmt.toUpperCase()} 변환 실패, TS로 저장함: ${e?.message ?? e}` };
  }
  h.close();
  await dir.removeEntry(tsName).catch(() => {});
  return { out: outName, ext: fmt, bytes: size };
}

function failReason(e) {
  return e instanceof HttpError && e.status >= 400 ? "e4XX_5XX_failure" : "other_failure";
}

function finish(job, post, reason, extra) {
  running.delete(job.id);
  post({ type: "done", reason, ...extra });
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === "start" && !running.has(m.job.id)) run(m.job);
  else if (m.type === "abort") running.get(m.id)?.ac.abort(new Error("user_abort"));
};
