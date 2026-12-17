// ncn-lib.js — คลังเพลง Nick Karaoke จากโฟลเดอร์ในเครื่อง (Chrome / Edge บนคอมพิวเตอร์)
// เลือกโฟลเดอร์ครั้งเดียว → ทำรายชื่อเพลง (อ่านหัวไฟล์ .LYR) → เก็บไว้ใน IndexedDB
// ไฟล์เพลงไม่ถูกอัปโหลดไปไหน อ่านจากเครื่องตอนจะเล่นเท่านั้น

const DB = 'karaoke-ncn', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function kvSet(k, v) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }

const TIS = new TextDecoder('windows-874');
const norm = s => s.toLowerCase().replace(/\s+/g, ' ');

export const supported = 'showDirectoryPicker' in window;

export class NcnLibrary {
  constructor() { this.root = null; this.index = []; this.dirs = null; }

  /** โหลดรายชื่อเพลงที่เคยทำไว้ (ไม่ต้องขอสิทธิ์) */
  async load() {
    try {
      this.root = (await kvGet('root')) || null;
      const idx = (await kvGet('index')) || [];
      this.setIndex(idx);
    } catch (e) { console.warn('ncn load', e); }
    return this.index.length;
  }
  setIndex(idx) {
    this.index = idx;
    for (const s of idx) s._q = norm(`${s.id} ${s.t} ${s.a}`);
  }
  get ready() { return !!this.root && this.index.length > 0; }

  /** ขอสิทธิ์อ่านโฟลเดอร์ (ต้องเรียกจากการกดปุ่ม/คีย์ของผู้ใช้) */
  async ensurePermission(interactive) {
    if (!this.root) return false;
    const opt = { mode: 'read' };
    if ((await this.root.queryPermission(opt)) === 'granted') return true;
    if (!interactive) return false;
    return (await this.root.requestPermission(opt)) === 'granted';
  }

  /** เลือกโฟลเดอร์ Nick Karaoke (ที่มีโฟลเดอร์ Song, Lyrics, Cursor) */
  async pick(onProgress) {
    const dir = await window.showDirectoryPicker({ id: 'nick-karaoke', mode: 'read' });
    const sub = await this._subdirs(dir);
    if (!sub) throw new Error('โฟลเดอร์นี้ไม่มี Song / Lyrics / Cursor — เลือกโฟลเดอร์ "Nick Karaoke" ที่มีสามโฟลเดอร์นี้อยู่ข้างใน');
    this.root = dir; this.dirs = sub;
    await kvSet('root', dir);
    await this.scan(onProgress, true);
    return this.index.length;
  }

  async _subdirs(dir) {
    const found = {};
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== 'directory') continue;
      const n = name.toLowerCase();
      if (n === 'song' || n === 'songs') found.song = h;
      else if (n === 'lyrics' || n === 'lyric' || n === 'lyr') found.lyr = h;
      else if (n === 'cursor' || n === 'cur') found.cur = h;
    }
    return found.song && found.lyr && found.cur ? found : null;
  }
  async _getDirs() {
    if (!this.dirs) this.dirs = await this._subdirs(this.root);
    if (!this.dirs) throw new Error('หาโฟลเดอร์ Song / Lyrics / Cursor ไม่เจอ');
    return this.dirs;
  }

  /** อ่านรายชื่อเพลงจากโฟลเดอร์ Lyrics (full=false: อ่านเฉพาะเพลงใหม่) */
  async scan(onProgress, full) {
    const { lyr } = await this._getDirs();
    const files = [];
    const walk = async (d, prefix) => {
      for await (const [name, h] of d.entries()) {
        if (h.kind === 'directory') await walk(h, prefix + name + '/');
        else if (/\.lyr$/i.test(name)) files.push([prefix + name.replace(/\.lyr$/i, ''), h]);
      }
    };
    onProgress && onProgress(0, 0);
    await walk(lyr, '');
    const old = full ? new Map() : new Map(this.index.map(s => [s.id, s]));
    const out = []; let done = 0;
    const todo = files.filter(([id]) => !old.has(id));
    for (const [id] of files) if (old.has(id)) out.push(old.get(id));
    // อ่านหัวไฟล์พร้อมกันทีละหลายไฟล์
    let k = 0;
    const worker = async () => {
      while (k < todo.length) {
        const [id, h] = todo[k++];
        try {
          const f = await h.getFile();
          const lines = TIS.decode(await f.slice(0, 600).arrayBuffer()).replace(/\r/g, '').split('\n');
          out.push({
            id,
            t: (lines[0] || id).replace(/\s*\(\s*[A-G][#b]?m?\s*\)\s*$/, '').trim(),
            a: (lines[1] || '').trim(),
            k: (lines[2] || '').trim(),
          });
        } catch { /* ข้ามไฟล์ที่อ่านไม่ได้ */ }
        if (++done % 200 === 0 && onProgress) onProgress(done, todo.length);
      }
    };
    await Promise.all(Array.from({ length: 24 }, worker));
    out.sort((a, b) => a.id.localeCompare(b.id));
    const clean = out.map(({ id, t, a, k }) => ({ id, t, a, k }));
    await kvSet('index', clean);
    this.setIndex(clean);
    onProgress && onProgress(todo.length, todo.length);
    return { total: clean.length, added: todo.length };
  }

  search(q, limit = 30) {
    const words = norm(q).split(' ').filter(Boolean);
    if (!words.length) return [];
    const out = [];
    for (const s of this.index) {
      if (words.every(w => s._q.includes(w))) { out.push(s); if (out.length >= limit) break; }
    }
    return out;
  }
  get(id) { return this.index.find(s => s.id === id); }

  /** อ่านไฟล์ MID/LYR/CUR ของเพลง (ต้องมีสิทธิ์อ่านแล้ว) */
  async read(id) {
    const dirs = await this._getDirs();
    const parts = id.split('/'), stem = parts.pop();
    const open = async (base, exts) => {
      let d = base;
      for (const p of parts) d = await d.getDirectoryHandle(p);
      for (const e of exts) {
        try { return await (await (await d.getFileHandle(stem + e)).getFile()).arrayBuffer(); } catch { /* ลองนามสกุลถัดไป */ }
      }
      throw new Error('ไม่พบไฟล์ ' + stem + exts[0]);
    };
    const [mid, lyr, cur] = await Promise.all([
      open(dirs.song, ['.MID', '.mid', '.Mid', '.KAR', '.kar']),
      open(dirs.lyr, ['.LYR', '.lyr', '.Lyr']),
      open(dirs.cur, ['.CUR', '.cur', '.Cur']),
    ]);
    return { mid, lyr, cur };
  }
}
