import { applyTheme, setTheme } from "../ui/theme.js";

const send = (m) => chrome.runtime.sendMessage(m);
const save = (patch) => send({ type: "settings:set", patch });

(async () => {
  await applyTheme();
  const s = await send({ type: "settings:get" });
  for (const el of document.querySelectorAll("input, select")) {
    const k = el.id;
    if (el.type === "checkbox") {
      el.checked = !!s[k];
      el.onchange = () => save({ [k]: el.checked });
    } else {
      el.value = String(s[k] ?? "");
      el.onchange = () => {
        let v = el.value.trim();
        if (k === "max_concurrent_downloads") v = Math.max(1, Math.min(10, Number(v) || 1));
        if (k === "preferred_quality") v = Number(v);
        if (k === "theme") setTheme(v);
        save({ [k]: v });
      };
    }
  }
})();
