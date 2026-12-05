// E2E 검증: 로컬 Chromium에 FDH를 올리고 테스트 서버의 HLS·직접 파일을 받아 결과를 확인함 (CDP 직접 사용, 의존성 없음)
// 사용: node tools/hls-test-server.js 실행 후  node tools/e2e.js <chromium.exe 경로>
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const CHROME = process.argv[2];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..");
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "fdh-e2e-"));
const DL = path.join(PROFILE, "dl");
fs.mkdirSync(DL);

// CDP 다운로드 경로 지정은 확장의 파일명 지정을 무시하므로 프로필 설정으로 다운로드 폴더를 정함
fs.mkdirSync(path.join(PROFILE, "Default"));
fs.writeFileSync(path.join(PROFILE, "Default", "Preferences"), JSON.stringify({ download: { default_directory: DL, prompt_for_download: false }, savefile: { default_directory: DL } }));
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const proc = spawn(CHROME, [
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, "--headless=new",
  `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

async function targets() { return (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); }

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const ready = new Promise((r) => (ws.onopen = r));
  const call = async (method, params = {}) => {
    await ready;
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params }));
    const m = await new Promise((r) => pending.set(i, r));
    if (m.error) throw new Error(JSON.stringify(m.error));
    return m.result;
  };
  const evaluate = async (expr) => {
    const r = await call("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { call, evaluate, close: () => ws.close() };
}

async function main() {
  let sw;
  for (let n = 0; n < 50 && !sw; n++) {
    await sleep(300);
    try { sw = (await targets()).find((t) => t.type === "service_worker" && t.url.includes("src/background/service.js")); } catch {}
  }
  if (!sw) throw new Error("확장 service worker를 찾지 못함 (--load-extension 미지원 브라우저일 수 있음)");
  const ext = cdp(sw.webSocketDebuggerUrl);
  const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const browser = cdp(version.webSocketDebuggerUrl);

  // service worker는 import()와 자기 자신에게 보내는 runtime 메시지가 안 되므로 확장 페이지를 열어 거기서 조작함
  const extId = new URL(sw.url).host;
  const { targetId: popId } = await browser.call("Target.createTarget", { url: `chrome-extension://${extId}/src/pages/log.html` });
  await sleep(1000);
  const pop = (await targets()).find((t) => t.id === popId);
  const page = cdp(pop.webSocketDebuggerUrl);
  const msg = (m) => page.evaluate(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);

  // 파일목록에 TEST-999를 넣어 중복 차단도 확인함
  await page.evaluate(`(async () => { const db = await import("/src/lib/db.js"); await db.put("files", { key: db.fileKey("TEST-999", ""), code: "TEST-999", filename: "", source: "upload", added: Date.now() }); })()`);

  await browser.call("Target.createTarget", { url: "http://localhost:8787/" });
  await sleep(3000);
  const tabId = await ext.evaluate(`chrome.tabs.query({url: "http://localhost:8787/*"}).then(t => t[0].id)`);
  const det = await ext.evaluate(`chrome.storage.session.get("tab:${tabId}").then(r => r["tab:${tabId}"] || [])`);
  console.log("감지:", det.map((d) => `${d.kind} ${d.url} variants=${d.variants?.length ?? "-"} referer=${d.headers?.referer ?? "-"}`));
  const hls = det.find((d) => d.kind === "hls");
  const direct = det.find((d) => d.kind === "direct");
  if (!hls) throw new Error("HLS 미감지");
  const badge = () => ext.evaluate(`chrome.action.getBadgeText({ tabId: ${tabId} })`);
  await sleep(500);
  console.log("배지(감지 후):", JSON.stringify(await badge()));


  const v720 = hls.variants.find((v) => v.height === 720);
  const blocked = await msg({ type: "enqueue", tabId, entryId: hls.id, variantUrl: v720.url, filename: "TEST-999 이미 있음" });
  console.log("중복 차단:", blocked.blocked ? blocked.blocked.label : "실패", blocked.blocked ? "" : JSON.stringify(blocked));

  const r1 = await msg({ type: "enqueue", tabId, entryId: hls.id, variantUrl: v720.url, filename: "TEST-001 테스트 영상" });
  if (!r1.job) throw new Error("HLS enqueue 실패 " + JSON.stringify(r1));

  // PAUSE=1: HLS를 받는 도중 일시정지했다가 재개해 이어 받기와 결과 일치를 확인함(서버는 SEG_DELAY_MS로 늦춤)
  if (process.env.PAUSE) {
    await sleep(1500);
    await msg({ type: "pause", id: r1.job.id });
    let pj;
    for (let n = 0; n < 20; n++) {
      await sleep(300);
      pj = (await msg({ type: "jobs" })).jobs.find((j) => j.id === r1.job.id);
      if (pj.status === "paused") break;
    }
    console.log("일시정지:", pj.status, `seg ${pj.segments_done}/${pj.segments_total}`, `${Math.round(pj.paused_percent ?? 0)}%`);
    await sleep(1000);
    const again = (await msg({ type: "jobs" })).jobs.find((j) => j.id === r1.job.id);
    console.log("일시정지 유지:", again.status);
    console.log("재개:", JSON.stringify(await msg({ type: "resume", ids: [r1.job.id] })));
  }
  if (direct) await msg({ type: "enqueue", tabId, entryId: direct.id, filename: "TEST-002 직접" });
  await sleep(500);
  console.log("배지(받는 중):", JSON.stringify(await badge()));

  let jobs = [];
  for (let n = 0; n < 120; n++) {
    await sleep(500);
    jobs = (await msg({ type: "jobs" })).jobs;
    if (jobs.every((j) => !["queued", "downloading", "finalizing"].includes(j.status))) break;
  }
  for (const j of jobs) console.log("작업:", j.filename, j.status, j.reason ?? "", `seg ${j.segments_done ?? "-"}/${j.segments_total ?? "-"} skip ${j.segments_skipped ?? "-"}`, j.error ?? "", j.saved_name ?? "");

  const files = fs.readdirSync(DL);
  console.log("저장 파일:", files);
  const ts = files.find((f) => f.endsWith(".ts"));
  if (ts) console.log("sha256(ts):", crypto.createHash("sha256").update(fs.readFileSync(path.join(DL, ts))).digest("hex"));
  const list = await page.evaluate(`import("/src/lib/db.js").then(db => db.all("files"))`);
  console.log("파일목록:", list.map((f) => `${f.code} | ${f.filename} | ${f.source}`));
  const log = await page.evaluate(`import("/src/lib/db.js").then(db => db.all("log"))`);
  console.log("로그 이벤트:", log.map((l) => `${l.event}:${l.video_code ?? ""}`).join(", "));

  // 임의 바이트 TS는 MP4로 바꿀 수 없으므로 TS로 남고 이유가 기록돼야 함
  const t1 = jobs.find((j) => j.filename === "TEST-001 테스트 영상");
  console.log("변환 불가 시:", t1?.ext, t1?.error ?? "");

  // REAL=1: 서버를 REAL_TS=<실제 TS>로 띄웠을 때 HLS를 받아 저장 형식(MP4)으로 바뀌는지 확인함
  if (process.env.REAL) {
    await browser.call("Target.createTarget", { url: "http://localhost:8787/real" });
    await sleep(2500);
    const rt = await ext.evaluate(`chrome.tabs.query({url: "http://localhost:8787/real"}).then(t => t[0].id)`);
    const rd = await ext.evaluate(`chrome.storage.session.get("tab:${rt}").then(r => r["tab:${rt}"] || [])`);
    const rh = rd.find((d) => d.kind === "hls");
    if (!rh) throw new Error("실제 TS HLS 미감지");
    const rj = await msg({ type: "enqueue", tabId: rt, entryId: rh.id, filename: "TEST-003 실제 영상" });
    let j;
    for (let n = 0; n < 60; n++) {
      await sleep(500);
      j = (await msg({ type: "jobs" })).jobs.find((x) => x.id === rj.job?.id);
      if (j && !["queued", "downloading", "finalizing"].includes(j.status)) break;
    }
    const f = fs.readdirSync(DL).find((x) => x.startsWith("TEST-003"));
    const head = f ? fs.readFileSync(path.join(DL, f)).subarray(4, 8).toString("latin1") : "";
    console.log("실제 TS 변환:", j?.status, j?.ext, f, `box=${head}`, j?.error ?? "");
  }

  // 재다운로드 시 파일목록 기준 차단 확인
  const again = await msg({ type: "dupcheck", filename: "TEST-001 테스트 영상" });
  console.log("완료 후 재요청 판정:", again.dup?.label ?? "없음");
  await sleep(500);
  console.log("배지(완료 후, 감지 2건 남음):", JSON.stringify(await badge()));
  await msg({ type: "panel:opened" });
  await sleep(500);
  console.log("배지(패널 연 뒤):", JSON.stringify(await badge()));

  // 패널 화면 저장: SHOT=폴더 경로를 주면 다크·라이트 PNG를 남김
  if (process.env.SHOT) {
    const { targetId } = await browser.call("Target.createTarget", { url: `chrome-extension://${extId}/src/popup/popup.html?tab=${tabId}` });
    await sleep(1500);
    const pt = (await targets()).find((t) => t.id === targetId);
    const pp = cdp(pt.webSocketDebuggerUrl);
    await pp.call("Emulation.setDeviceMetricsOverride", { width: 452, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const theme of ["dark", "light"]) {
      await pp.evaluate(`document.documentElement.dataset.theme = "${theme}"; document.body.style.maxHeight = "none"`);
      await sleep(400);
      const h = await pp.evaluate("document.body.scrollHeight");
      await pp.call("Emulation.setDeviceMetricsOverride", { width: 452, height: h, deviceScaleFactor: 1, mobile: false });
      const { data } = await pp.call("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(process.env.SHOT, `panel-${theme}.png`), Buffer.from(data, "base64"));
    }
    // 헤더 설정 버튼으로 설정 화면이 열리는지 확인함
    await pp.evaluate(`document.getElementById("openSettings").click()`);
    await sleep(1000);
    console.log("설정 버튼:", (await targets()).some((t) => t.url.includes("src/options/options.html")) ? "열림" : "안 열림(실패)");
    pp.close();

    const { targetId: oid } = await browser.call("Target.createTarget", { url: `chrome-extension://${extId}/src/options/options.html` });
    await sleep(1500);
    const op = cdp((await targets()).find((t) => t.id === oid).webSocketDebuggerUrl);
    await op.call("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
    await op.evaluate(`document.documentElement.dataset.theme = "dark"`);
    await sleep(400);
    const oh = await op.evaluate("document.documentElement.scrollHeight");
    await op.call("Emulation.setDeviceMetricsOverride", { width: 1100, height: oh, deviceScaleFactor: 1, mobile: false });
    const { data: od } = await op.call("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(process.env.SHOT, "options-dark.png"), Buffer.from(od, "base64"));

    // 설정 화면 조작이 저장되는지 확인함
    await op.evaluate(`document.querySelector('[data-key=theme] button[value=light]').click();
      document.querySelector('input[data-key=notify_found]').click();
      const q = document.querySelector('select[data-key=preferred_quality]'); q.value = "720"; q.dispatchEvent(new Event("change"));`);
    await sleep(500);
    const st = await msg({ type: "settings:get" });
    console.log("설정 저장:", `theme=${st.theme} notify_found=${st.notify_found} preferred_quality=${st.preferred_quality}`);
    op.close();
    console.log("패널 화면:", process.env.SHOT);
  }
  // 파일 삭제: 직접 파일 작업의 저장 파일을 지우고 패널 목록에서 빠지는지 확인함
  const dj = jobs.find((j) => j.kind === "direct" && j.status === "completed");
  if (dj) {
    await msg({ type: "delete-file", id: dj.id });
    await sleep(500);
    const after = (await msg({ type: "jobs" })).jobs.find((j) => j.id === dj.id);
    console.log("파일 삭제:", fs.readdirSync(DL).includes("TEST-002 직접.mp4") ? "남음(실패)" : "지워짐", "hidden=" + after.hidden);
  }
  page.close(); ext.close(); browser.close();
}

main().catch((e) => { console.error("E2E 실패:", e.message); process.exitCode = 1; }).finally(async () => {
  proc.kill();
  await sleep(500);
  console.log("프로필:", PROFILE);
});
