// Karaoke Web — server
// ค้นหาเพลงจาก YouTube ด้วย yt-dlp, ดาวน์โหลดมาเก็บในโฟลเดอร์ cache/
// แล้วเสิร์ฟไฟล์จากเครื่องเอง (same-origin) เพื่อให้หน้าเว็บแยกเสียงซ้าย/ขวาด้วย Web Audio ได้

const express = require('express');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const CACHE = path.join(ROOT, 'cache');
const BIN = path.join(ROOT, 'bin');
const IS_WIN = process.platform === 'win32';
const MAX_PARALLEL = 2;          // ดาวน์โหลดพร้อมกันสูงสุดกี่เพลง
const MAX_HEIGHT = Number(process.env.MAX_HEIGHT) || 720;
const CACHE_MAX_GB = Number(process.env.CACHE_MAX_GB) || 5; // เก็บเพลงในเครื่องได้สูงสุดกี่ GB (เกินแล้วลบเพลงที่ไม่ได้เปิดนานที่สุด)
const EXTRA_ARGS = (process.env.YTDLP_EXTRA_ARGS || '').split(' ').filter(Boolean); // เช่น --cookies-from-browser chrome

fs.mkdirSync(CACHE, { recursive: true });

function findBin(name) {
  const local = path.join(BIN, IS_WIN ? `${name}.exe` : name);
  return fs.existsSync(local) ? local : name; // ไม่มีใน bin/ ก็ใช้จาก PATH
}
const YTDLP = findBin('yt-dlp');
const FFMPEG = findBin('ffmpeg');
const ytdlpCheck = spawnSync(YTDLP, ['--version'], { encoding: 'utf8', windowsHide: true });
const YTDLP_VERSION = ytdlpCheck.status === 0 ? ytdlpCheck.stdout.trim() : null;
const HAS_FFMPEG = spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0;

const BASE_ARGS = ['--no-warnings', '--encoding', 'utf-8', ...EXTRA_ARGS];
if (HAS_FFMPEG && FFMPEG !== 'ffmpeg') BASE_ARGS.push('--ffmpeg-location', FFMPEG);

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

// ---------- คลังเพลงในเครื่อง ----------
const LIB_FILE = path.join(CACHE, 'library.json');
let library = {};
try { library = JSON.parse(fs.readFileSync(LIB_FILE, 'utf8')); } catch { /* ยังไม่มี */ }

function findCached(id) {
  for (const ext of ['mp4', 'webm']) {
    const f = path.join(CACHE, `${id}.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}
function saveLibrary() {
  try { fs.writeFileSync(LIB_FILE, JSON.stringify(library, null, 1)); } catch (e) { console.error(e); }
}
for (const id of Object.keys(library)) if (!findCached(id)) delete library[id];
saveLibrary();

let saveTimer = null;
function touch(id) {            // บันทึกเวลาที่ใช้เพลงล่าสุด (ใช้ตัดสินว่าจะลบเพลงไหนก่อน)
  if (!library[id]) return;
  library[id].lastUsed = Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveLibrary, 2000);
}

// ---------- ลบเพลง ----------
async function removeFiles(id) {
  const files = fs.readdirSync(CACHE).filter(f => f.startsWith(id + '.'));
  for (const f of files) {
    // maxRetries: Windows อาจล็อกไฟล์ชั่วคราวขณะเบราว์เซอร์เพิ่งปิดไฟล์
    await fs.promises.rm(path.join(CACHE, f), { force: true, maxRetries: 8, retryDelay: 500 });
  }
}
async function deleteSong(id) {
  const job = jobs.get(id);
  if (job && job.proc && job.status === 'downloading') { job.cancelled = true; job.proc.kill(); }
  jobs.delete(id);
  const i = waiting.indexOf(id); if (i >= 0) waiting.splice(i, 1);
  delete library[id];
  saveLibrary();
  await removeFiles(id);
}
function cacheUsage() {
  let bytes = 0, count = 0;
  for (const f of fs.readdirSync(CACHE)) {
    if (!/^[\w-]{11}\.(mp4|webm)$/.test(f)) continue;
    try { bytes += fs.statSync(path.join(CACHE, f)).size; count++; } catch { /* ignore */ }
  }
  return { bytes, count, maxBytes: CACHE_MAX_GB * 1024 ** 3 };
}
// เกินขนาดที่กำหนด → ลบเพลงที่ไม่ได้ใช้นานที่สุด (ไม่แตะเพลงที่ใช้ใน 3 ชม. ล่าสุด)
async function pruneCache() {
  let { bytes, maxBytes } = cacheUsage();
  if (bytes <= maxBytes) return;
  const recent = Date.now() - 3 * 3600e3;
  const old = Object.values(library)
    .filter(s => (s.lastUsed || s.addedAt || 0) < recent)
    .sort((a, b) => (a.lastUsed || a.addedAt || 0) - (b.lastUsed || b.addedAt || 0));
  for (const s of old) {
    if (bytes <= maxBytes) break;
    const f = findCached(s.id);
    const size = f ? fs.statSync(f).size : 0;
    try { await deleteSong(s.id); bytes -= size; console.log(`🗑 ลบเพลงเก่าเพราะพื้นที่เต็ม: ${s.title}`); } catch { /* ignore */ }
  }
}

// ---------- เรียก yt-dlp ----------
function runYtdlp(args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const p = spawn(YTDLP, [...BASE_ARGS, ...args], { windowsHide: true });
    const out = [], err = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => err.push(d));
    const t = setTimeout(() => { p.kill(); reject(new Error('yt-dlp timeout')); }, timeoutMs);
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.on('close', code => {
      clearTimeout(t);
      if (code === 0) return resolve(Buffer.concat(out).toString('utf8'));
      const msg = Buffer.concat(err).toString('utf8').trim().split('\n').pop();
      reject(new Error(msg || `yt-dlp exit ${code}`));
    });
  });
}

// ---------- ดาวน์โหลด (คิวเบื้องหลัง) ----------
const jobs = new Map();   // id -> {status, progress, error, meta}
const waiting = [];
let active = 0;

function statusOf(id) {
  if (findCached(id)) return { status: 'ready', progress: 100 };
  const j = jobs.get(id);
  if (j) return { status: j.status, progress: Math.round(j.progress), error: j.error };
  return { status: 'none', progress: 0 };
}

function prepare(id, meta) {
  if (findCached(id)) {
    if (!library[id] && meta.title) { library[id] = { id, ...meta, addedAt: Date.now() }; saveLibrary(); }
    touch(id);
    return;
  }
  const j = jobs.get(id);
  if (j && j.status !== 'error') return; // กำลังโหลด/รอคิวอยู่แล้ว
  jobs.set(id, { status: 'queued', progress: 0, meta });
  waiting.push(id);
  pump();
}

function pump() {
  while (active < MAX_PARALLEL && waiting.length) startDownload(waiting.shift());
}

function cleanupPartial(id) {
  for (const f of fs.readdirSync(CACHE)) {
    if (f.startsWith(id + '.') && !/^[\w-]{11}\.(mp4|webm)$/.test(f)) {
      try { fs.unlinkSync(path.join(CACHE, f)); } catch { /* ignore */ }
    }
  }
}

function startDownload(id) {
  const job = jobs.get(id);
  active++;
  job.status = 'downloading';
  const h = MAX_HEIGHT;
  // แบบมี ffmpeg: วิดีโอ H.264 + เสียง m4a แล้วรวมเป็น mp4 / ไม่มี ffmpeg: ไฟล์ mp4 ตัวเดียว (ปกติ 360p)
  const fmt = HAS_FFMPEG
    ? `bv*[height<=${h}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/b[ext=mp4][height<=${h}]/b[ext=mp4]`
    : `b[ext=mp4][height<=${h}]/b[ext=mp4]/b`;
  const args = [
    ...BASE_ARGS, '-f', fmt, '--no-playlist', '--newline',
    '-o', path.join(CACHE, '%(id)s.%(ext)s'),
  ];
  if (HAS_FFMPEG) args.push('--merge-output-format', 'mp4');
  args.push(`https://www.youtube.com/watch?v=${id}`);

  const p = spawn(YTDLP, args, { windowsHide: true });
  job.proc = p;
  let stream = 0, lastErr = '';
  const expected = HAS_FFMPEG ? 2 : 1;
  p.stdout.on('data', buf => {
    for (const line of buf.toString('utf8').split(/\r?\n/)) {
      if (line.includes('[download] Destination:')) stream++;
      const m = line.match(/\[download\]\s+([\d.]+)%/);
      if (m) {
        const idx = Math.max(1, stream);
        job.progress = Math.min(99, ((idx - 1) * 100 + parseFloat(m[1])) / Math.max(expected, idx));
      }
      if (line.includes('[Merger]')) job.progress = 99;
    }
  });
  p.stderr.on('data', d => {
    const s = d.toString('utf8').trim();
    if (s) lastErr = s.split('\n').pop();
  });
  const done = ok => {
    active--;
    job.proc = null;
    if (job.cancelled) { cleanupPartial(id); pump(); return; }
    if (ok && findCached(id)) {
      job.status = 'ready'; job.progress = 100;
      library[id] = { id, ...job.meta, addedAt: Date.now(), lastUsed: Date.now() };
      saveLibrary();
      pruneCache().catch(() => {});
      console.log(`✔ โหลดเสร็จ: ${job.meta.title || id}`);
    } else {
      job.status = 'error';
      job.error = lastErr || 'ดาวน์โหลดไม่สำเร็จ';
      cleanupPartial(id);
      console.error(`✘ โหลดไม่สำเร็จ ${id}: ${job.error}`);
    }
    pump();
  };
  p.on('error', e => { lastErr = e.message; done(false); });
  p.on('close', code => done(code === 0));
}

// ---------- API ----------
const app = express();
app.use(express.static(path.join(ROOT, 'public')));
// เวอร์ชันเว็บ (โฟลเดอร์ docs: เพลง Nick, รีโมตมือถือ, ปุ่ม iPad) เปิดจากเครื่องได้ที่ /web/
app.use('/web', express.static(path.join(ROOT, 'docs')));

app.get('/api/info', (req, res) => {
  res.json({ ytdlp: YTDLP_VERSION, ffmpeg: HAS_FFMPEG });
});

const searchCache = new Map();
app.get('/api/search', async (req, res) => {
  let q = String(req.query.q || '').trim().slice(0, 120);
  if (!q) return res.json({ results: [] });
  if (req.query.suffix === '1' && !/karaoke|คาราโอเกะ/i.test(q)) q += ' karaoke';
  try {
    let rows;
    const hit = searchCache.get(q);
    if (hit && Date.now() - hit.t < 10 * 60e3) rows = hit.rows;
    else {
      const data = JSON.parse(await runYtdlp([`ytsearch20:${q}`, '--flat-playlist', '-J']));
      rows = (data.entries || [])
        .filter(e => e && ID_RE.test(e.id) && e.live_status !== 'is_live')
        .map(e => ({
          id: e.id,
          title: e.title || e.id,
          duration: e.duration || 0,
          channel: e.channel || e.uploader || '',
          thumb: `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`,
        }));
      searchCache.set(q, { t: Date.now(), rows });
    }
    res.json({ results: rows.map(r => ({ ...r, cached: !!findCached(r.id) })) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/library', (req, res) => {
  const words = String(req.query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const list = Object.values(library)
    .filter(s => words.every(w => `${s.title} ${s.channel || ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
    .slice(0, 30)
    .map(s => ({ ...s, thumb: `https://i.ytimg.com/vi/${s.id}/mqdefault.jpg`, cached: true }));
  res.json({ results: list });
});

app.get('/api/prepare/:id', (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).json({ error: 'bad id' });
  prepare(id, {
    title: String(req.query.title || id).slice(0, 300),
    channel: String(req.query.channel || '').slice(0, 120),
    duration: Number(req.query.duration) || 0,
  });
  res.json(statusOf(id));
});

app.get('/api/status', (req, res) => {
  const out = {};
  for (const id of String(req.query.ids || '').split(',')) if (ID_RE.test(id)) out[id] = statusOf(id);
  res.json(out);
});

app.get('/media/:id', (req, res) => {
  const { id } = req.params;
  const f = ID_RE.test(id) && findCached(id);
  if (!f) return res.status(404).end();
  touch(id);
  res.sendFile(f); // รองรับ Range (เลื่อนเพลงได้)
});

app.delete('/api/media/:id', async (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: 'bad id' });
  try { await deleteSong(id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, error: e.code === 'EBUSY' ? 'ไฟล์กำลังถูกใช้อยู่ ลองใหม่อีกครั้ง' : e.message }); }
});

app.get('/api/cache', (req, res) => res.json(cacheUsage()));

app.post('/api/cache/clear', async (req, res) => {
  const keep = new Set(String(req.query.keep || '').split(',').filter(id => ID_RE.test(id)));
  const ids = new Set([...Object.keys(library), ...fs.readdirSync(CACHE).map(f => f.slice(0, 11)).filter(id => ID_RE.test(id))]);
  let deleted = 0;
  for (const id of ids) {
    if (keep.has(id)) continue;
    try { await deleteSong(id); deleted++; } catch { /* ignore */ }
  }
  res.json({ ok: true, deleted });
});

const server = app.listen(PORT, () => {
  console.log('==============================================');
  console.log(`  🎤 Karaoke พร้อมใช้งาน: http://localhost:${PORT}`);
  console.log(`  🎹 เวอร์ชันเว็บ (เพลง Nick / รีโมตมือถือ): http://localhost:${PORT}/web/`);
  console.log('==============================================');
  if (!YTDLP_VERSION) console.warn('⚠ ไม่พบ yt-dlp — ใส่ yt-dlp(.exe) ไว้ในโฟลเดอร์ bin/ หรือติดตั้งให้อยู่ใน PATH');
  else console.log(`  yt-dlp ${YTDLP_VERSION}`);
  const u = cacheUsage();
  console.log(`  เพลงในเครื่อง: ${u.count} เพลง (${(u.bytes / 1048576).toFixed(0)} MB / สูงสุด ${CACHE_MAX_GB} GB)`);
  if (!HAS_FFMPEG) console.warn('⚠ ไม่พบ ffmpeg — จะโหลดได้แค่วิดีโอความละเอียดต่ำ (ปกติ 360p)');
  console.log('  (ปิดหน้าต่างนี้ = ปิดโปรแกรมคาราโอเกะ)');
  if (process.env.OPEN_BROWSER) openBrowser(`http://localhost:${PORT}`);
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error(`⚠ พอร์ต ${PORT} ถูกใช้อยู่ (อาจเปิดโปรแกรมนี้ค้างไว้อีกหน้าต่าง) — ปิดหน้าต่างเดิมก่อน หรือตั้ง PORT=3001`);
  } else console.error(e);
  process.exit(1);
});

function openBrowser(url) {
  const cmd = IS_WIN ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* ignore */ }
}
