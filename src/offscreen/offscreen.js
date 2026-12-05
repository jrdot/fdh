// offscreen 문서: HLS Worker 호스트, OPFS 결과 파일의 blob URL 생성·정리
const worker = new Worker(new URL("../worker/hls-worker.js", import.meta.url), { type: "module" });
const urls = new Map();

worker.onmessage = (ev) => {
  chrome.runtime.sendMessage({ target: "sw", type: "worker", msg: ev.data }).catch(() => {});
};

async function jobDir(id) {
  const root = await navigator.storage.getDirectory();
  const jobs = await root.getDirectoryHandle("jobs", { create: true });
  return jobs.getDirectoryHandle(id);
}

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m.target !== "offscreen") return;
  (async () => {
    switch (m.type) {
      case "start": worker.postMessage({ type: "start", job: m.job }); return { ok: true };
      case "abort": worker.postMessage({ type: "abort", id: m.id }); return { ok: true };
      case "url": {
        const file = await (await (await jobDir(m.id)).getFileHandle(m.name)).getFile();

        // MIME이 없으면 Chrome이 확장자를 .txt로 바꾸므로 결과 컨테이너 타입을 지정함
        const ext = m.name.split(".").pop();
        const type = { mp4: "video/mp4", mkv: "video/x-matroska", mov: "video/quicktime" }[ext] || "video/mp2t";
        const url = URL.createObjectURL(new Blob([file], { type }));
        urls.set(m.id, url);
        return { url };
      }
      case "cleanup": {
        const u = urls.get(m.id);
        if (u) { URL.revokeObjectURL(u); urls.delete(m.id); }
        try {
          const root = await navigator.storage.getDirectory();
          const jobs = await root.getDirectoryHandle("jobs", { create: true });
          await jobs.removeEntry(m.id, { recursive: true });
        } catch {}
        return { ok: true };
      }
      case "ping": return { ok: true };
    }
    return { ok: false };
  })().then(reply, (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});
