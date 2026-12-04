// 파일목록 업로드 파서. json/csv/txt/xml 등 형식 무관하게 { code, filename? } 목록을 뽑음
import { extractCode, normCode } from "./videocode.js";

const CODE_HEADERS = ["filecode", "code", "videocode", "video_code", "영상코드", "코드"];
const NAME_HEADERS = ["filename", "file", "name", "파일명", "title"];

function entryFromName(name) {
  const filename = String(name ?? "").trim();
  if (!filename) return null;
  const code = normCode(extractCode(filename));
  if (!code) return null;

  // 공백이 없으면 코드만 있는 줄로 봄(파일명 정보 없음)
  const hasTitle = /[\s　 ]/u.test(filename.trim());
  return hasTitle ? { code, filename } : { code };
}

function splitCsvLine(line, sep) {
  const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseDelimited(lines) {
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(",") ? "," : null;
  if (!sep) return null;
  const head = splitCsvLine(lines[0], sep).map((h) => h.trim().toLowerCase());
  const ci = head.findIndex((h) => CODE_HEADERS.includes(h));
  const ni = head.findIndex((h) => NAME_HEADERS.includes(h));
  const out = [];
  if (ci >= 0 || ni >= 0) {
    for (const line of lines.slice(1)) {
      const cells = splitCsvLine(line, sep);
      const name = ni >= 0 ? cells[ni] : "";
      const e = name ? entryFromName(name) : null;
      if (e) { out.push(e); continue; }
      const code = ci >= 0 ? normCode(extractCode(cells[ci])) : "";
      if (code) out.push({ code });
    }
    return out;
  }

  // 헤더가 없으면 마지막 컬럼을 이름으로 봄
  for (const line of lines) {
    const cells = splitCsvLine(line, sep);
    const e = entryFromName(cells[cells.length - 1]);
    if (e) out.push(e);
  }
  return out;
}

function collectJson(v, out) {
  if (v == null) return;
  if (typeof v === "string") { const e = entryFromName(v); if (e) out.push(e); return; }
  if (Array.isArray(v)) { v.forEach((x) => collectJson(x, out)); return; }
  if (typeof v === "object") {
    const keys = Object.keys(v);
    const nk = keys.find((k) => NAME_HEADERS.includes(k.toLowerCase()));
    const ck = keys.find((k) => CODE_HEADERS.includes(k.toLowerCase()));
    if (nk && typeof v[nk] === "string") { const e = entryFromName(v[nk]); if (e) { out.push(e); return; } }
    if (ck && typeof v[ck] === "string") { const c = normCode(extractCode(v[ck])); if (c) { out.push({ code: c }); return; } }
    Object.values(v).forEach((x) => collectJson(x, out));
  }
}

function parseXml(text) {
  const out = [];
  const re = /<(\w+)[^>]*>([^<]+)<\/\1>/g;
  let m;
  while ((m = re.exec(text))) {
    const tag = m[1].toLowerCase();
    const val = m[2].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    if (NAME_HEADERS.includes(tag)) { const e = entryFromName(val); if (e) out.push(e); }
    else if (CODE_HEADERS.includes(tag)) { const c = normCode(extractCode(val)); if (c) out.push({ code: c }); }
  }
  return out;
}

export function parseList(text, fileName = "") {
  const t = String(text ?? "").replace(/^﻿/, "");
  const ext = fileName.toLowerCase().split(".").pop();
  const trimmed = t.trim();
  let out = null;

  if (ext === "json" || /^[[{]/.test(trimmed)) {
    try { out = []; collectJson(JSON.parse(trimmed), out); } catch { out = null; }
  }
  if (!out && (ext === "xml" || trimmed.startsWith("<"))) out = parseXml(trimmed);
  if (!out) {
    const lines = t.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return [];
    out = parseDelimited(lines) ?? lines.map(entryFromName).filter(Boolean);
  }
  return dedupe(out);
}

// 같은 코드는 파일명이 있는 항목을 우선해 하나로 합침
export function dedupe(entries) {
  const m = new Map();
  for (const e of entries) {
    const key = e.code + "\n" + (e.filename ?? "");
    if (!m.has(key)) m.set(key, e);
  }
  return [...m.values()];
}
