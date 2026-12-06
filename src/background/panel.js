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
// chrome:// 등 주입할 수 없는 페이지면 윈도우형으로 대신 엶
export async function toggleFloating(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: floating, args: [panelUrl("floating", tabId)] });
  } catch {
    await openPanelWindow(tabId);
  }
}

// 페이지에 주입되는 함수. 바깥 변수를 쓰지 않아야 함
function floating(src) {
  const ID = "fdh-floating";
  const old = document.getElementById(ID);
  if (old) { old.remove(); return; }

  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;top:16px;right:16px;width:452px;height:600px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;border-radius:10px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.35);";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    .grip { flex: none; height: 14px; cursor: move; display: grid; place-items: center; background: #2a2a31; touch-action: none; }
    .grip::before { content: ""; width: 36px; height: 4px; border-radius: 2px; background: #8a8a92; }
    iframe { flex: 1; width: 100%; border: 0; color-scheme: normal; }
  </style><div class="grip" title="끌어서 옮김"></div>`;
  const frame = document.createElement("iframe");
  frame.src = src;
  root.append(frame);
  document.documentElement.append(host);

  const place = (left, top) => {
    const x = Math.max(0, Math.min(left, innerWidth - host.offsetWidth));
    const y = Math.max(0, Math.min(top, innerHeight - 40));
    Object.assign(host.style, { left: `${x}px`, top: `${y}px`, right: "auto" });
  };
  chrome.storage.local.get("floating_pos").then(({ floating_pos: p }) => { if (p) place(p.left, p.top); });

  const grip = root.querySelector(".grip");
  grip.onpointerdown = (e) => {
    const r = host.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    grip.setPointerCapture(e.pointerId);
    frame.style.pointerEvents = "none";
    grip.onpointermove = (m) => place(m.clientX - dx, m.clientY - dy);
    grip.onpointerup = () => {
      grip.onpointermove = grip.onpointerup = null;
      frame.style.pointerEvents = "";
      const b = host.getBoundingClientRect();
      chrome.storage.local.set({ floating_pos: { left: b.left, top: b.top } });
    };
  };

  // 패널 안의 창 전환 버튼이 닫기를 요청함
  addEventListener("message", function onMsg(e) {
    if (e.source !== frame.contentWindow || e.data?.fdh !== "close") return;
    removeEventListener("message", onMsg);
    host.remove();
  });
}
