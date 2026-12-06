// 스마트 네이밍: 사이트 규칙으로 파일명(확장자 제외)을 만듦
// 설정값: naming_template, naming_max_len, naming_doc_first, naming_rules[{ site, template, selector, max_len, doc_first, replace: [[from, to]] }]

export const NAMING_DEFAULTS = { naming_template: "%title", naming_max_len: 64, naming_doc_first: false, naming_rules: [] };
export const VARS = ["%title", "%hostname", "%selector"];

const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

// 사이트 패턴: *는 아무 글자. /가 있으면 호스트+경로, 없으면 호스트와 비교. *.a.com은 a.com 자신도 맞음
export function matchSite(pattern, url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const p = String(pattern || "").trim().toLowerCase().replace(/^https?:\/\//, "");
  if (!p) return false;
  const target = p.includes("/") ? u.hostname + u.pathname : u.hostname;
  const re = (x) => new RegExp("^" + x.split("*").map(esc).join(".*") + (p.includes("/") ? "" : "$"), "i");
  if (re(p).test(target)) return true;
  return p.startsWith("*.") && re(p.slice(2)).test(target);
}

// 주소에 맞는 첫 규칙과 기본값을 합친 실제 적용값
export function resolve(s, url) {
  const rule = (s.naming_rules || []).find((r) => matchSite(r.site, url)) || null;
  return {
    rule,
    template: rule?.template?.trim() || s.naming_template || NAMING_DEFAULTS.naming_template,
    max_len: Number(rule?.max_len) > 0 ? Number(rule.max_len) : Number(s.naming_max_len) > 0 ? Number(s.naming_max_len) : NAMING_DEFAULTS.naming_max_len,
    doc_first: rule ? !!rule.doc_first : !!s.naming_doc_first,
    selector: rule?.selector?.trim() || "",
    replace: rule?.replace || [],
  };
}

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// ctx: { doc: 문서 제목, video: 영상 제목(og:title 등), hostname, selector: 선택자 요소 글자 }
export function buildName(r, ctx) {
  const title = clean(r.doc_first ? ctx.doc || ctx.video : ctx.video || ctx.doc);
  const vals = { title, hostname: clean(ctx.hostname), selector: clean(ctx.selector) };
  let name = clean(r.template.replace(/%(title|hostname|selector)/g, (_, k) => vals[k]));
  for (const [from, to] of r.replace || []) {
    if (!from) continue;
    try { name = name.replace(new RegExp(from, "g"), to ?? ""); } catch {}
  }
  name = clean(name);
  if (name.length > r.max_len) name = name.slice(0, r.max_len).trim();
  return name || title || clean(ctx.doc) || "video";
}

// ---------- TOML ----------
const q = (s) => '"' + String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t") + '"';

export function toToml(s) {
  const out = ["# FDH 스마트 네이밍", "[naming]", `template = ${q(s.naming_template ?? "%title")}`, `max_length = ${Number(s.naming_max_len) || 64}`, `prefer_document_title = ${!!s.naming_doc_first}`];
  for (const r of s.naming_rules || []) {
    out.push("", "[[rule]]", `site = ${q(r.site)}`, `template = ${q(r.template)}`);
    if (r.selector) out.push(`selector = ${q(r.selector)}`);
    if (Number(r.max_len) > 0) out.push(`max_length = ${Number(r.max_len)}`);
    out.push(`prefer_document_title = ${!!r.doc_first}`);
    if (r.replace?.length) out.push(`replace = [${r.replace.map(([a, b]) => `[${q(a)}, ${q(b)}]`).join(", ")}]`);
  }
  return out.join("\n") + "\n";
}

// 이 형식에 필요한 만큼만 읽음: [표], [[표 배열]], 문자열("…", '…'), 정수, 참거짓, 배열
export function fromToml(text) {
  const root = {};
  let cur = root;
  let i = 0;
  const src = String(text).replace(/\r\n?/g, "\n");
  const err = (m) => { throw new Error(`TOML ${src.slice(0, i).split("\n").length}번째 줄: ${m}`); };
  const ws = () => { for (;;) { while (/[ \t]/.test(src[i])) i++; if (src[i] === "#") { while (i < src.length && src[i] !== "\n") i++; } else break; } };
  const wsnl = () => { for (;;) { ws(); if (src[i] === "\n") i++; else break; } };
  const key = () => { const m = /^[A-Za-z0-9_-]+/.exec(src.slice(i)); if (!m) err("키가 없음"); i += m[0].length; return m[0]; };
  const value = () => {
    const c = src[i];
    if (c === '"') {
      i++; let s = "";
      while (src[i] !== '"') {
        if (i >= src.length || src[i] === "\n") err("문자열이 닫히지 않음");
        if (src[i] === "\\") { const e = src[++i]; s += { n: "\n", t: "\t", '"': '"', "\\": "\\", r: "\r" }[e] ?? err(`알 수 없는 이스케이프 \\${e}`); i++; }
        else s += src[i++];
      }
      i++; return s;
    }
    if (c === "'") { const j = src.indexOf("'", i + 1); if (j < 0 || src.slice(i, j).includes("\n")) err("문자열이 닫히지 않음"); const s = src.slice(i + 1, j); i = j + 1; return s; }
    if (c === "[") {
      i++; const a = [];
      for (;;) { wsnl(); if (src[i] === "]") { i++; return a; } a.push(value()); wsnl(); if (src[i] === ",") i++; else if (src[i] !== "]") err("배열 구분이 잘못됨"); }
    }
    const m = /^(true|false|[+-]?\d+)/.exec(src.slice(i));
    if (!m) err("값을 읽을 수 없음");
    i += m[0].length;
    return m[0] === "true" ? true : m[0] === "false" ? false : Number(m[0]);
  };
  while (i < src.length) {
    wsnl();
    if (i >= src.length) break;
    if (src.startsWith("[[", i)) { i += 2; ws(); const k = key(); ws(); if (!src.startsWith("]]", i)) err("]]가 없음"); i += 2; (root[k] ??= []).push((cur = {})); }
    else if (src[i] === "[") { i++; ws(); const k = key(); ws(); if (src[i] !== "]") err("]가 없음"); i++; cur = root[k] ??= {}; }
    else { const k = key(); ws(); if (src[i] !== "=") err("=가 없음"); i++; ws(); cur[k] = value(); }
    ws();
    if (i < src.length && src[i] !== "\n") err("줄 끝에 남은 글자가 있음");
  }
  const n = root.naming || {};
  const str = (v) => (typeof v === "string" ? v : "");
  return {
    naming_template: str(n.template) || "%title",
    naming_max_len: Number(n.max_length) > 0 ? Number(n.max_length) : 64,
    naming_doc_first: !!n.prefer_document_title,
    naming_rules: (root.rule || []).filter((r) => str(r.site)).map((r) => ({
      site: r.site, template: str(r.template), selector: str(r.selector),
      max_len: Number(r.max_length) > 0 ? Number(r.max_length) : null, doc_first: !!r.prefer_document_title,
      replace: Array.isArray(r.replace) ? r.replace.filter((x) => Array.isArray(x) && typeof x[0] === "string").map(([a, b]) => [a, str(b)]) : [],
    })),
  };
}

// 페이지에 주입해 이름 재료를 모음(chrome.scripting.executeScript용, 바깥 변수 쓰지 않음)
export function pageInfo(selector) {
  const meta = (p) => document.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.content?.trim() || "";
  const video = meta("og:title") || meta("twitter:title") || "";
  let sel = "";
  if (selector) { try { sel = document.querySelector(selector)?.textContent?.trim() || ""; } catch {} }
  return { doc: document.title, video, selector: sel };
}
