// 테마: 설정값 theme = "system"(기본) | "light" | "dark"
// system이면 html[data-theme]를 지워 CSS가 prefers-color-scheme을 따르게 함

export async function applyTheme() {
  const { settings: s } = await chrome.storage.local.get("settings");
  setTheme(s?.theme ?? "system");
}

export function setTheme(theme) {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

// 지금 화면에 보이는 테마
export function currentTheme() {
  const t = document.documentElement.dataset.theme;
  if (t) return t;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

// 헤더 버튼: 라이트 ↔ 다크 전환. 누르면 시스템 따름을 끄고 고정값으로 저장함
export async function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  await chrome.runtime.sendMessage({ type: "settings:set", patch: { theme: next } });
  return next;
}

// 다른 창에서 테마를 바꾸면 따라감
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && c.settings) setTheme(c.settings.newValue?.theme ?? "system");
});
