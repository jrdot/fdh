// 오픈소스 고지: 라이선스 원문은 배포한 libav 파일 머리말을 그대로 보여 줌
import { shell } from "./shell.js";

const SRC = "../vendor/libav/libav-6.11.9.0.2-fdh-remux.wasm.mjs";

await shell("settings");
document.getElementById("ver").textContent = `FDH ${chrome.runtime.getManifest().version}`;
const s = await (await fetch(SRC)).text();
const head = s.slice(s.indexOf("/*!") + 3, s.indexOf("*/"));
document.getElementById("text").textContent = head.split("\n").map((l) => l.replace(/^ \* ?/, "")).join("\n").trim();
