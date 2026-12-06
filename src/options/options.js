import { applyTheme, setTheme } from "../ui/theme.js";
import { icon } from "../ui/icons.js";
import { ORDER } from "../lib/status.js";
import { fmtTime } from "../pages/util.js";
import * as db from "../lib/db.js";
import { initNaming } from "./naming-ui.js";

const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
const save = (patch) => send({ type: "settings:set", patch });

// 알림 표 행: 뱃지 글자, 언제, 툴바 설정 키, 데스크톱 설정 키. 행 순서는 표시 우선순위(ORDER)
const STATES = {
  error: ["오류", "타임아웃·예외로 멈춤", "badge_error", "notify_error"],
  downloading: ["다운", "받는 중(받는 중·대기 항목 수 표시)", "badge_downloading", "notify_downloading"],
  completed: ["완료", "받기가 모두 끝남(패널을 열면 지움)", "badge_completed", "notify_complete"],
  found: ["검색 완료", "받을 수 있는 영상을 찾음", "badge_found", "notify_found"],
  dup: ["중복", "찾은 영상이 모두 파일목록에 있음", "badge_dup", "notify_dup"],
  scanning: ["검색 중", "페이지에서 영상을 찾는 중", "badge_scanning", "notify_scanning"],
  none: ["검색 종료", "영상을 찾지 못함(아이콘 회색)", "badge_none", "notify_none"],
};

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function sw(key) {
  const input = el("input", { type: "checkbox" });
  input.dataset.key = key;
  return el("label", { className: "sw" }, input, el("i"));
}

function buildNotifyRows() {
  $("notifyRows").replaceChildren(...ORDER.map((st) => {
    const [label, when, bk, nk] = STATES[st];
    return el("tr", {}, el("td", {}, el("span", { className: `badge ${st}`, textContent: label })), el("td", { textContent: when }), el("td", {}, sw(bk)), el("td", {}, sw(nk)));
  }));
}

async function buildKeys() {
  const cmds = await chrome.commands.getAll();
  const label = { _execute_action: ["앱 열기·닫기", "패널을 열거나 닫음"], "open-log": ["로그 화면", "로그 페이지를 새 탭으로 엶"], download: ["받기", "현재 탭에서 첫 번째 영상 받기 — 패널의 받기와 같음"] };
  $("keyRows").replaceChildren(...cmds.filter((c) => label[c.name]).map((c) => {
    const keys = c.shortcut ? c.shortcut.split("+").flatMap((k, i) => (i ? [el("span", { className: "plus", textContent: "+" }), el("kbd", { textContent: k })] : [el("kbd", { textContent: k })])) : [el("small", { className: "todo", textContent: "지정 안 됨" })];
    return el("div", { className: "item" }, el("div", { className: "t" }, el("b", { textContent: label[c.name][0] }), el("small", { textContent: label[c.name][1] })), el("div", {}, ...keys));
  }));
}

function bind(s) {
  for (const e of document.querySelectorAll("[data-key]")) {
    const k = e.dataset.key;
    if (e.classList.contains("seg")) {
      const mark = (v) => e.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.value === v));
      mark(s[k]);
      e.onclick = (ev) => {
        const v = ev.target.closest("button")?.value;
        if (!v) return;
        mark(v);
        if (k === "theme") setTheme(v);
        save({ [k]: v });
      };
    } else if (e.classList.contains("forms")) {
      for (const r of e.querySelectorAll("input")) { r.checked = r.value === s[k]; r.onchange = () => save({ [k]: r.value }); }
    } else if (e.type === "checkbox") {
      e.checked = !!s[k];
      e.onchange = () => save({ [k]: e.checked });
    } else {
      e.value = String(s[k] ?? "");
      e.onchange = () => save({ [k]: "num" in e.dataset ? Number(e.value) : e.value.trim() });
    }
  }
}

async function filesInfo() {
  const files = await db.all("files");
  $("filesCount").textContent = `${files.length.toLocaleString()}건`;
  const last = Math.max(0, ...files.map((f) => f.added || 0));
  $("filesWhen").textContent = last ? `마지막 변경 ${fmtTime(last).slice(0, 16)}` : "등록된 항목 없음";
}

// 스크롤 위치에 맞춰 왼쪽 메뉴 강조
function spy() {
  const links = [...document.querySelectorAll("nav a")];
  const io = new IntersectionObserver((es) => {
    for (const en of es) if (en.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.hash === `#${en.target.id}`));
  }, { rootMargin: "-20% 0px -70% 0px" });
  document.querySelectorAll("main section").forEach((s) => io.observe(s));
}

(async () => {
  await applyTheme();
  $("logo").prepend(icon("download", 20));
  $("version").textContent = `버전 ${chrome.runtime.getManifest().version} · 감지·다운로드 동작은 VDH 동작 분석을 참고해 새로 작성함.`;
  buildNotifyRows();
  await buildKeys();
  bind(await send({ type: "settings:get" }));
  await initNaming();
  document.addEventListener("fdh:settings", (e) => bind(e.detail));
  filesInfo();
  spy();

  $("openShortcuts").onclick = () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  $("clearHistory").onclick = async () => {
    if (!confirm("작업 기록과 임시 파일을 지움. 받는 중·일시정지 작업, 파일목록, 설정은 남음.\n\n되돌릴 수 없음. 지울까?")) return;
    const r = await send({ type: "history:clear" });
    alert(`끝난 작업 ${r.removed}건과 로그를 지움`);
  };
  $("reset").onclick = async () => {
    if (!confirm("모든 설정을 처음 값으로 되돌릴까?")) return;
    const s = await send({ type: "settings:reset" });
    setTheme(s.theme);
    bind(s);
  };
})();
