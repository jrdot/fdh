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


  const v720 = hls.variants.find((v) => v.height === 720);
  const blocked = await msg({ type: "enqueue", tabId, entryId: hls.id, variantUrl: v720.url, filename: "TEST-999 이미 있음" });
  console.log("중복 차단:", blocked.blocked ? blocked.blocked.label : "실패", blocked.blocked ? "" : JSON.stringify(blocked));

  const r1 = await msg({ type: "enqueue", tabId, entryId: hls.id, variantUrl: v720.url, filename: "TEST-001 테스트 영상" });
  if (!r1.job) throw new Error("HLS enqueue 실패 " + JSON.stringify(r1));
  if (direct) await msg({ type: "enqueue", tabId, entryId: direct.id, filename: "TEST-002 직접" });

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

  // 재다운로드 시 파일목록 기준 차단 확인
  const again = await msg({ type: "dupcheck", filename: "TEST-001 테스트 영상" });
  console.log("완료 후 재요청 판정:", again.dup?.label ?? "없음");
  page.close(); ext.close(); browser.close();
}

main().catch((e) => { console.error("E2E 실패:", e.message); process.exitCode = 1; }).finally(async () => {
  proc.kill();
  await sleep(500);
  console.log("프로필:", PROFILE);
});
