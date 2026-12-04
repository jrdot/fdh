// IndexedDB 래퍼. service worker, offscreen worker, 확장 페이지에서 공용으로 씀

const NAME = "fdh";
const VERSION = 1;
let dbp = null;

export function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const jobs = db.createObjectStore("jobs", { keyPath: "id" });
      jobs.createIndex("status", "status");
      const segs = db.createObjectStore("segments", { keyPath: ["job_id", "index"] });
      segs.createIndex("job_id", "job_id");
      const files = db.createObjectStore("files", { keyPath: "key" });
      files.createIndex("code", "code");
      const log = db.createObjectStore("log", { keyPath: "seq", autoIncrement: true });
      log.createIndex("job_id", "job_id");
      log.createIndex("ts", "ts");
    };
    req.onsuccess = () => {
      const db = req.result;

      // 다른 컨텍스트가 버전을 올리면 연결을 닫고 다음 호출 때 다시 엶
      db.onversionchange = () => { db.close(); dbp = null; };
      resolve(db);
    };
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

async function tx(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    Promise.resolve(fn(t.objectStore(store))).then((v) => { out = v; }, reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const get = (store, key) => tx(store, "readonly", (s) => wrap(s.get(key)));
export const put = (store, val) => tx(store, "readwrite", (s) => wrap(s.put(val)));
export const del = (store, key) => tx(store, "readwrite", (s) => wrap(s.delete(key)));
export const all = (store) => tx(store, "readonly", (s) => wrap(s.getAll()));
export const clear = (store) => tx(store, "readwrite", (s) => wrap(s.clear()));
export const count = (store) => tx(store, "readonly", (s) => wrap(s.count()));
export const byIndex = (store, index, key) => tx(store, "readonly", (s) => wrap(s.index(index).getAll(key)));

export function putMany(store, vals) {
  return tx(store, "readwrite", (s) => { for (const v of vals) s.put(v); });
}

export function delMany(store, keys) {
  return tx(store, "readwrite", (s) => { for (const k of keys) s.delete(k); });
}

export function delByIndex(store, index, key) {
  return tx(store, "readwrite", (s) =>
    wrap(s.index(index).getAllKeys(key)).then((keys) => { for (const k of keys) s.delete(k); }));
}

// 파일목록 키: 코드 + 파일명(없으면 빈 문자열)
export const fileKey = (code, filename) => `${code}\n${filename ?? ""}`;
