// 로그·파일목록·전체 탭 공통: 상단 이동 메뉴와 테마 버튼
import { icon } from "../ui/icons.js";
import { applyTheme, toggleTheme, currentTheme } from "../ui/theme.js";

const TABS = [
  ["log", "로그", "log.html"],
  ["files", "파일목록", "files.html"],
  ["tabs", "전체 탭", "tabs.html"],
  ["settings", "설정", "../options/options.html"],
];

export async function shell(current) {
  await applyTheme();
  const nav = document.createElement("nav");
  nav.className = "nav";
  const logo = document.createElement("span");
  logo.className = "logo";
  logo.append(icon("download", 18), "FDH");
  const tabs = document.createElement("div");
  tabs.className = "tabs";
  for (const [key, label, href] of TABS) {
    const a = Object.assign(document.createElement("a"), { href, textContent: label });
    if (key === current) a.className = "on";
    tabs.append(a);
  }
  const theme = Object.assign(document.createElement("button"), { className: "ib", title: "테마 전환" });
  const paint = () => theme.replaceChildren(icon(currentTheme() === "dark" ? "sun" : "moon", 20));
  theme.onclick = async () => { await toggleTheme(); paint(); };
  paint();
  const sp = document.createElement("span");
  sp.className = "grow";
  nav.append(logo, tabs, sp, theme);
  document.body.prepend(nav);
}

export function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null && k !== false) e.append(k);
  return e;
}

export const nf = (n) => Number(n || 0).toLocaleString("ko-KR");
