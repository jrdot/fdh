// 설정 > 스마트 네이밍: 사이트 규칙 목록·편집 창·TOML·미리보기
import { icon } from "../ui/icons.js";
import { toToml, fromToml } from "../lib/naming.js";
import { download, stamp } from "../pages/util.js";

const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null && k !== false) e.append(k);
  return e;
}

let s = {};
const rules = () => s.naming_rules || [];
const saveRules = async (list) => { s = await send({ type: "settings:set", patch: { naming_rules: list } }); render(); };

// 미리보기 대상: 마지막으로 쓴 웹 페이지 탭(확장 화면 제외)
async function previewTab() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((t) => /^https?:/.test(t.url || "")).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

async function preview(box, override) {
  const tab = await previewTab();
  if (!tab) { box.replaceChildren(el("span", { textContent: "미리보기 · 열린 웹 페이지 탭이 없음" })); return; }
  const r = await send({ type: "naming:suggest", tabId: tab.id, settings: override });
  let where = tab.url;
  try { const u = new URL(tab.url); where = u.hostname + u.pathname; } catch {}
  const parts = [["규칙", r.rule ?? "기본"], ["선택자", r.selector], ["영상 제목", r.video], ["문서 제목", r.doc]].filter(([, v]) => v);
  box.replaceChildren(
    el("div", { textContent: `미리보기 · 현재 탭 ${where}` }),
    el("div", { className: "pv-line" }, ...parts.map(([k, v]) => el("span", {}, el("i", { textContent: k }), v))),
    el("div", { className: "pv-name", textContent: r.name ? r.name + ".mp4" : "(이름 없음)" }));
}

function render() {
  const list = rules();
  const rows = list.map((r, i) => {
    const edit = el("button", { className: "ib", title: "편집" }, icon("pen", 16));
    edit.onclick = () => openDialog(i);
    const del = el("button", { className: "ib", title: "삭제" }, icon("trash", 16));
    del.onclick = () => { if (confirm(`규칙 ${r.site}을 삭제할까?`)) saveRules(list.filter((_, j) => j !== i)); };
    const tr = el("tr", { draggable: true, title: "끌어서 순서 바꾸기" },
      el("td", { textContent: r.site }),
      el("td", { textContent: r.template || "(기본 템플릿)" }),
      el("td", { textContent: r.selector || "—" }),
      el("td", { textContent: r.max_len || "—" }),
      el("td", {}, edit, del));

    // 끌어서 순서 바꾸기: 위 규칙이 먼저 적용되므로 순서가 중요함
    tr.ondragstart = (e) => e.dataTransfer.setData("text/plain", String(i));
    tr.ondragover = (e) => { e.preventDefault(); tr.classList.add("over"); };
    tr.ondragleave = () => tr.classList.remove("over");
    tr.ondrop = (e) => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData("text/plain"));
      if (from === i || Number.isNaN(from)) return render();
      const next = [...list];
      const [m] = next.splice(from, 1);
      next.splice(from < i ? i - 1 : i, 0, m);
      saveRules(next);
    };
    return tr;
  });
  if (!rows.length) rows.push(el("tr", {}, el("td", { colSpan: 5, className: "empty", textContent: "규칙 없음. 모든 사이트에 기본 템플릿을 씀" })));
  $("ruleRows").replaceChildren(...rows);
  preview($("namingPreview"));
}

// ---------- 편집 창 ----------
let editing = -1;
const form = () => $("ruleForm");

function repRow(from = "", to = "") {
  const a = el("input", { type: "text", value: from, placeholder: "정규식" });
  const b = el("input", { type: "text", value: to, placeholder: "(지움)" });
  const del = el("button", { type: "button", className: "ib", title: "삭제" }, icon("trash", 16));
  const row = el("div", { className: "rep" }, a, el("span", { textContent: "→" }), b, del);
  const check = () => { try { new RegExp(a.value); a.classList.remove("bad"); a.title = ""; } catch (e) { a.classList.add("bad"); a.title = e.message; } };
  a.oninput = () => { check(); livePreview(); };
  b.oninput = livePreview;
  del.onclick = () => { row.remove(); livePreview(); };
  check();
  return row;
}

function readForm() {
  const f = form().elements;
  return {
    site: f.site.value.trim(),
    template: f.template.value.trim(),
    selector: f.selector.value.trim(),
    max_len: Number(f.max_len.value) > 0 ? Number(f.max_len.value) : null,
    doc_first: f.doc_first.checked,
    replace: [...$("repRows").querySelectorAll(".rep")].map((r) => [...r.querySelectorAll("input")].map((x) => x.value)).filter(([a]) => a),
  };
}

// 편집 중인 규칙을 맨 위에 둔 것처럼 미리보기
let pvTimer;
function livePreview() {
  clearTimeout(pvTimer);
  pvTimer = setTimeout(() => {
    const r = readForm();
    const others = rules().filter((_, i) => i !== editing);
    preview($("dlgPreview"), { naming_rules: r.site ? [r, ...others] : others });
  }, 250);
}

function openDialog(i) {
  editing = i;
  const r = rules()[i] ?? { site: "", template: "%title", selector: "", max_len: null, doc_first: false, replace: [] };
  const f = form().elements;
  f.site.value = r.site;
  f.template.value = r.template;
  f.selector.value = r.selector;
  f.max_len.value = r.max_len ?? "";
  f.doc_first.checked = !!r.doc_first;
  $("dlgLenHint").textContent = `비우면 기본값 ${s.naming_max_len || 64}`;
  $("repRows").replaceChildren(...r.replace.map(([a, b]) => repRow(a, b)));
  $("dlgPreview").replaceChildren();
  $("ruleDlg").returnValue = "";
  $("ruleDlg").showModal();
  livePreview();
}

async function onClose() {
  if ($("ruleDlg").returnValue !== "save") return;
  const r = readForm();
  if (!r.site) return;
  const list = [...rules()];
  if (editing >= 0) list[editing] = r; else list.push(r);
  await saveRules(list);
}

export async function initNaming() {
  s = await send({ type: "settings:get" });
  const x = document.querySelector("#ruleForm .xbtn");
  x.append(icon("x", 18));
  $("ruleAdd").onclick = () => openDialog(-1);
  $("repAdd").onclick = () => { $("repRows").append(repRow()); };
  $("ruleDlg").addEventListener("close", onClose);
  form().addEventListener("input", livePreview);

  // 잘못된 정규식이 있으면 저장하지 않음
  $("dlgSave").onclick = (e) => {
    if ($("repRows").querySelector(".bad")) { e.preventDefault(); alert("바꾸기 규칙에 잘못된 정규식이 있음"); }
  };

  // 변수 칩을 누르면 템플릿 입력의 커서 위치에 넣음
  $("dlgVars").onclick = (e) => {
    const v = e.target.closest(".chip")?.dataset.v;
    if (!v) return;
    const t = form().elements.template;
    const p = t.selectionStart ?? t.value.length;
    const pre = t.value.slice(0, p);
    const ins = (pre && !pre.endsWith(" ") ? " " : "") + v;
    t.value = pre + ins + t.value.slice(t.selectionEnd ?? p);
    t.focus();
    t.setSelectionRange(p + ins.length, p + ins.length);
    livePreview();
  };

  $("tomlOut").onclick = () => download(`fdh_naming_${stamp()}.toml`, toToml(s), "application/toml");
  $("tomlIn").onclick = () => $("tomlFile").click();
  $("tomlFile").onchange = async () => {
    const f = $("tomlFile").files[0];
    $("tomlFile").value = "";
    if (!f) return;
    let next;
    try { next = fromToml(await f.text()); } catch (e) { alert(`가져오지 못함\n${e.message}`); return; }
    if (!confirm(`${f.name}\n규칙 ${next.naming_rules.length}개와 기본 템플릿·최대 길이·문서 제목 우선 설정으로 지금 설정을 바꿈. 바꿀까?`)) return;
    s = await send({ type: "settings:set", patch: next });
    document.dispatchEvent(new CustomEvent("fdh:settings", { detail: s }));
    render();
  };

  // 다른 곳(기본 템플릿 입력 등)에서 설정이 바뀌면 다시 그림
  chrome.storage.onChanged.addListener(async (c, area) => {
    if (area !== "local" || !c.settings) return;
    s = await send({ type: "settings:get" });
    render();
  });
  render();
}
