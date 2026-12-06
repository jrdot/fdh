// 패널 형태(설정 panel_mode): popup(박스형) | window(윈도우형) | sidebar(사이드바) | floating(플로팅)
// popup·sidebar는 툴바 클릭을 브라우저가 처리하고, window·floating은 action.onClicked에서 엶
export const PANEL_MODES = ["popup", "window", "sidebar", "floating"];
const PAGE = "src/popup/popup.html";
const panelUrl = (mode, tabId) => chrome.runtime.getURL(`${PAGE}?mode=${mode}${tabId ? `&tab=${tabId}` : ""}`);

export async function applyPanelMode(mode) {
  await chrome.action.setPopup({ popup: mode === "popup" ? PAGE : "" });
  await chrome.sidePanel.setOptions({ path: `${PAGE}?mode=sidebar`, enabled: true });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: mode === "sidebar" });
}

// 서비스 워커가 다시 떠도 창을 찾을 수 있게 열린 문서 목록에서 찾음
async function panelWindowId() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
  return ctx.find((c) => c.documentUrl?.startsWith(panelUrl("window")))?.windowId ?? null;
}

// 윈도우형: 이미 열려 있으면 대상 탭만 바꾸고 앞으로 가져옴. 위치·크기는 마지막 값을 씀
export async function openPanelWindow(tabId) {
  const url = panelUrl("window", tabId);
  const id = await panelWindowId();
  if (id != null) {
    const [t] = await chrome.tabs.query({ windowId: id });
    await chrome.tabs.update(t.id, { url });
    await chrome.windows.update(id, { focused: true });
    return;
  }
  const { panel_window: b } = await chrome.storage.local.get("panel_window");
  await chrome.windows.create({ url, type: "popup", width: b?.width ?? 470, height: b?.height ?? 660, ...(b ? { left: b.left, top: b.top } : {}) });
}

chrome.windows.onBoundsChanged.addListener(async (w) => {
  if (w.id !== (await panelWindowId())) return;
  await chrome.storage.local.set({ panel_window: { left: w.left, top: w.top, width: w.width, height: w.height } });
});

// 플로팅: 페이지에 패널 iframe을 띄움. 이미 있으면 닫음(툴바 클릭 토글)
// chrome:// 등 주입할 수 없는 페이지면 그 탭에서만 박스형으로 대신 엶
export async function toggleFloating(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: floating, args: [panelUrl("floating", tabId)] });
  } catch {
    const tab = await chrome.tabs.get(tabId);
    await chrome.action.setPopup({ tabId, popup: PAGE });
    await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => openPanelWindow(tabId));
  }
}

// 페이지에 주입되는 함수. 바깥 변수를 쓰지 않아야 함
// 색 값은 docs/design-system/tokens.json(다크)과 같음. 페이지 안이라 tokens.css를 쓸 수 없어 여기서 정의함
function floating(src) {
  const ID = "fdh-floating";
  const old = document.getElementById(ID);
  if (old) { old.remove(); return; }

  const KEY = "floating_sites";
  const site = location.hostname || "_";
  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;top:16px;right:16px;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host { --bg:#2b2b31; --head:#26262c; --fg:#fff; --fg-2:#b4b4bc; --fg-3:#7a7a84; --line-soft:#2f2f36; --primary:#0176f9; --on-color:#fff;
      --ok:#04b014; --err:#dc0000; --muted:#767676; }
    .wrap { font: 11px "Pretendard","Noto Sans KR","Malgun Gothic",system-ui,sans-serif; }
    .panel { width: 452px; height: 600px; max-height: calc(100vh - 32px); display: flex; flex-direction: column; border-radius: 10px; overflow: hidden; box-shadow: 0 8px 32px rgba(0,0,0,.35); background: var(--bg); }
    .top { flex: none; height: 24px; display: flex; align-items: center; gap: 4px; padding: 0 4px 0 10px; background: var(--head); color: var(--fg-3); cursor: move; touch-action: none; user-select: none; }
    .top span { flex: 1; }
    .top button { width: 22px; height: 20px; border: 0; border-radius: 4px; background: none; color: var(--fg-2); font: 14px/1 system-ui; cursor: pointer; }
    .top button:hover { background: var(--line-soft); color: var(--fg); }
    iframe { flex: 1; width: 100%; border: 0; color-scheme: normal; }
    .pill { display: none; align-items: center; gap: 8px; height: 36px; padding: 0 12px 0 8px; border: 0; border-radius: 18px; background: var(--head); color: var(--fg); font-family: inherit; font-size: 13px; font-weight: 700; box-shadow: 0 4px 16px rgba(0,0,0,.35); cursor: pointer; touch-action: none; }
    .pill i { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 4px; background: var(--primary); color: var(--on-color); }
    .chip { padding: 2px 8px; border-radius: 10px; font-size: 11px; color: var(--on-color); background: var(--primary); }
    .chip:empty { display: none; }
    .chip.found { background: var(--ok); } .chip.done { background: var(--muted); } .chip.error { background: var(--err); }
    .min .panel { display: none; } .min .pill { display: inline-flex; }
  </style>
  <div class="wrap"><div class="panel"><div class="top" title="끌어서 옮김"><span>⠿ 끌어서 옮기기</span><button class="fold" title="접기">–</button><button class="close" title="닫기">✕</button></div></div>
  <button class="pill" title="펼치기"><i><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg></i>FDH<span class="chip"></span></button></div>`;
  const wrap = root.querySelector(".wrap");
  const frame = document.createElement("iframe");
  frame.src = src;
  root.querySelector(".panel").append(frame);
  document.documentElement.append(host);

  // 위치·접힘 상태는 사이트별로 기억함
  let state = { left: null, top: null, min: false };
  const save = () => chrome.storage.local.get(KEY).then((o) => chrome.storage.local.set({ [KEY]: { ...(o[KEY] || {}), [site]: state } }));
  const place = (left, top) => {
    const x = Math.max(0, Math.min(left, innerWidth - host.offsetWidth));
    const y = Math.max(0, Math.min(top, innerHeight - 40));
    Object.assign(host.style, { left: `${x}px`, top: `${y}px`, right: "auto" });
    state.left = x; state.top = y;
  };
  const setMin = (on) => { state.min = on; wrap.classList.toggle("min", on); };
  chrome.storage.local.get(KEY).then((o) => {
    const p = o[KEY]?.[site];
    if (!p) return;
    setMin(!!p.min);
    if (p.left != null) place(p.left, p.top);
  });
  addEventListener("resize", () => { if (state.left != null) place(state.left, state.top); });

  // 머리 막대나 알약을 끌어 옮김. 알약은 거의 안 움직였으면 펼침
  const drag = (el, onClick) => {
    el.onpointerdown = (e) => {
      if (e.target.closest("button") && e.target.closest("button") !== el) return;
      const r = host.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top, sx = e.clientX, sy = e.clientY;
      let moved = false;
      el.setPointerCapture(e.pointerId);
      frame.style.pointerEvents = "none";
      el.onpointermove = (m) => { if (Math.abs(m.clientX - sx) + Math.abs(m.clientY - sy) > 4) moved = true; if (moved) place(m.clientX - dx, m.clientY - dy); };
      el.onpointerup = () => {
        el.onpointermove = el.onpointerup = null;
        frame.style.pointerEvents = "";
        if (moved) save(); else onClick?.();
      };
    };
  };
  drag(root.querySelector(".top"));
  drag(root.querySelector(".pill"), () => { setMin(false); save(); });
  root.querySelector(".fold").onclick = () => { setMin(true); save(); };
  root.querySelector(".close").onclick = () => host.remove();

  // 동영상 전체 화면일 때는 숨김
  const onFs = () => { host.style.display = document.fullscreenElement ? "none" : ""; };
  document.addEventListener("fullscreenchange", onFs);

  // 패널이 보내는 메시지: 닫기(창 전환), 알약에 보일 상태
  const chip = root.querySelector(".chip");
  addEventListener("message", function onMsg(e) {
    if (e.source !== frame.contentWindow) return;
    if (e.data?.fdh === "status") { chip.className = `chip ${e.data.kind || ""}`; chip.textContent = e.data.text || ""; }
    if (e.data?.fdh === "close") { removeEventListener("message", onMsg); document.removeEventListener("fullscreenchange", onFs); host.remove(); }
  });
}
