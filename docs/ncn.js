// ncn.js — เล่นเพลง Nick Karaoke (NCN: .MID + .LYR + .CUR) ในเบราว์เซอร์
// เสียงดนตรี: SpessaSynth (AudioWorklet) + SoundFont GeneralUser GS
// เนื้อร้อง: .LYR (TIS-620) วิ่งตามเวลาใน .CUR (ค่า × PPQ / 24 = tick)
import { WorkletSynthesizer, Sequencer } from './vendor/spessasynth.js';

const BASE = new URL('.', import.meta.url).href;

// ---------------------------------------------------------------- MIDI (อ่านเฉพาะที่ต้องใช้)
export function parseMidiInfo(buf) {
  const d = new DataView(buf);
  const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
  if (str(0, 4) !== 'MThd') throw new Error('ไม่ใช่ไฟล์ MIDI');
  const ntrks = d.getUint16(10), div = d.getUint16(12);
  if (div & 0x8000) throw new Error('MIDI แบบ SMPTE ยังไม่รองรับ');
  const ppq = div;
  const tempos = [];                      // [tick, usPerQuarter]
  const notes = Array.from({ length: 16 }, () => []);
  const drums = [];                       // [tick, โน้ตกลอง] ของช่อง 10
  let p = 8 + d.getUint32(4), maxTick = 0;
  for (let t = 0; t < ntrks && p + 8 <= buf.byteLength; t++) {
    if (str(p, 4) !== 'MTrk') break;
    const len = d.getUint32(p + 4), end = Math.min(p + 8 + len, buf.byteLength);
    let i = p + 8, tick = 0, run = 0;
    const vlq = () => { let v = 0, b; do { b = d.getUint8(i++); v = (v << 7) | (b & 0x7f); } while (b & 0x80 && i < end); return v; };
    while (i < end) {
      tick += vlq();
      let st = d.getUint8(i);
      if (st & 0x80) i++; else st = run;
      if (st === 0xff) {
        const type = d.getUint8(i++), l = vlq();
        if (type === 0x51 && l === 3) tempos.push([tick, (d.getUint8(i) << 16) | (d.getUint8(i + 1) << 8) | d.getUint8(i + 2)]);
        i += l;
      } else if (st === 0xf0 || st === 0xf7) { i += vlq(); }
      else {
        run = st;
        const hi = st & 0xf0, ch = st & 0x0f;
        if (hi === 0xc0 || hi === 0xd0) i += 1;
        else {
          const a = d.getUint8(i), b = d.getUint8(i + 1); i += 2;
          if (hi === 0x90 && b > 0) { notes[ch].push(tick); if (ch === 9) drums.push([tick, a]); }
        }
      }
    }
    maxTick = Math.max(maxTick, tick);
    p = end;
  }
  tempos.sort((a, b) => a[0] - b[0]);
  if (!tempos.length || tempos[0][0] > 0) tempos.unshift([0, 500000]);
  // ตารางแปลง tick → วินาที
  const segs = []; let sec = 0;
  for (let k = 0; k < tempos.length; k++) {
    const [tk, us] = tempos[k];
    if (k > 0) { const [ptk, pus] = tempos[k - 1]; sec += ((tk - ptk) * pus) / 1e6 / ppq; }
    segs.push({ tick: tk, sec, us });
  }
  const tickToSec = tick => {
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].tick <= tick) lo = m; else hi = m - 1; }
    const s = segs[lo];
    return s.sec + ((tick - s.tick) * s.us) / 1e6 / ppq;
  };
  notes.forEach(n => n.sort((a, b) => a - b));
  return { ppq, notes, drums, maxTick, tickToSec, bpm: 60e6 / tempos[0][1] };
}

// ---------------------------------------------------------------- LYR / CUR
const TIS = new TextDecoder('windows-874');
export function parseLyr(buf) {
  const lines = TIS.decode(buf).replace(/\r/g, '').split('\n');
  const title = (lines[0] || '').replace(/\s*\(\s*[A-G][#b]?m?\s*\)\s*$/, '').trim();
  const body = lines.slice(4);
  while (body.length && !body[body.length - 1].trim()) body.pop();
  return { title, artist: (lines[1] || '').trim(), key: (lines[2] || '').trim(), lines: body };
}
export function parseCur(buf) {
  const n = buf.byteLength >> 1, dv = new DataView(buf), v = [];
  for (let i = 0; i < n; i++) {
    const x = dv.getUint16(i * 2, true);
    if (v.length && x < v[v.length - 1]) break;       // ส่วนท้ายที่เป็นขยะ (ค่าลดลง) → ตัดทิ้ง
    v.push(x);
  }
  return v;
}

// ตัวอักษรไทยที่ซ้อนบน/ล่าง (ไม่ขยับตำแหน่ง) — รวมไว้กับตัวหน้า
const isComb = c => /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(c);

/** สร้างไทม์ไลน์: แต่ละบรรทัด → กลุ่มตัวอักษร (cluster) พร้อมเวลาเริ่ม (วินาที) */
export function buildTimeline(lyr, cur, midi) {
  const toSec = c => midi.tickToSec((c * midi.ppq) / 24);
  let idx = 0;
  const last = cur.length ? cur[cur.length - 1] : 0;
  const at = i => toSec(i < cur.length ? cur[i] : last);
  const lines = lyr.lines.map(text => {
    const clusters = [];
    for (let j = 0; j < text.length; j++) {
      const ch = text[j], t = at(idx++);
      if (clusters.length && isComb(ch)) clusters[clusters.length - 1].text += ch;
      else clusters.push({ text: ch, t });
    }
    const endT = at(idx++);           // ตำแหน่งขึ้นบรรทัดใหม่
    return { text, clusters, start: clusters.length ? clusters[0].t : endT, end: endT };
  });
  return lines;
}

/** หาช่องทำนองร้องนำ: ช่องที่โน้ตส่วนใหญ่ตรงกับจังหวะเนื้อร้อง */
export function detectMelody(midi, cur) {
  const tol = midi.ppq / 8;
  const ticks = [...new Set(cur)].map(c => (c * midi.ppq) / 24).sort((a, b) => a - b);
  let best = -1, bestScore = 0;
  midi.notes.forEach((L, ch) => {
    if (ch === 9 || L.length < 40) return;
    let hit = 0, j = 0;
    for (const x of L) {
      while (j < ticks.length && ticks[j] < x - tol) j++;
      if (j < ticks.length && ticks[j] <= x + tol) hit++;
    }
    const prec = hit / L.length;
    if (prec > bestScore) { bestScore = prec; best = ch; }
  });
  return bestScore >= 0.6 ? best : -1;
}

// ---------------------------------------------------------------- ตัวเล่น
export class NcnPlayer {
  constructor(stageEl) {
    this.stage = stageEl;
    this.ctx = null; this.synth = null; this.seq = null; this.gain = null;
    this.timeline = []; this.song = null; this.melodyCh = -1; this.melodyOn = true;
    this.keyShift = 0; this.onEnded = null; this._raf = 0; this._ready = null; this._shown = [-1, -1];
    this.slots = [...stageEl.querySelectorAll('.ln')];
  }

  init(onProgress) {
    if (this._ready) return this._ready;
    this._ready = (async () => {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (!this.ctx.audioWorklet) throw new Error('เบราว์เซอร์นี้เล่น MIDI ไม่ได้ (ต้องเปิดผ่าน https หรือ localhost)');
      await this.ctx.audioWorklet.addModule(BASE + 'vendor/spessasynth_processor.min.js');
      this.synth = new WorkletSynthesizer(this.ctx);
      onProgress && onProgress('กำลังโหลดเสียงเครื่องดนตรี (ครั้งแรก ~8 MB)…');
      const sf = await fetch(BASE + 'vendor/GeneralUserGS.sf3').then(r => { if (!r.ok) throw new Error('โหลด SoundFont ไม่ได้'); return r.arrayBuffer(); });
      await this.synth.soundBankManager.addSoundBank(sf, 'main');
      await this.synth.isReady;
      this.gain = this.ctx.createGain();
      this.synth.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.seq = new Sequencer(this.synth, { skipToFirstNoteOn: false });
      this.seq.loopCount = 0;
      this.seq.eventHandler.addEvent('songEnded', 'karaoke', () => { this._stopLoop(); this.onEnded && this.onEnded(); });
    })();
    this._ready.catch(() => { this._ready = null; });
    return this._ready;
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  async play(files, opts = {}) {
    await this.init(opts.onProgress);
    this.resume();
    const midi = parseMidiInfo(files.mid);
    const lyr = parseLyr(files.lyr);
    const cur = parseCur(files.cur);
    this.song = { ...lyr, midi };
    this.timeline = buildTimeline(lyr, cur, midi);
    this.melodyCh = detectMelody(midi, cur);
    // จังหวะให้ตัวการ์ตูนเต้นตามเสียง: กลองเบส → กระโดด, สแนร์ → สะบัดแขน, พยางค์ที่ร้อง → ขยับปาก
    const uniq = a => a.sort((x, y) => x - y).filter((x, i, arr) => !i || x - arr[i - 1] > 0.09);
    this.hits = {
      kick: uniq(midi.drums.filter(d => d[1] === 35 || d[1] === 36).map(d => midi.tickToSec(d[0]))),
      snare: uniq(midi.drums.filter(d => d[1] === 38 || d[1] === 40 || d[1] === 37 || d[1] === 39).map(d => midi.tickToSec(d[0]))),
      sing: uniq([].concat(...this.timeline.map(l => l.clusters.filter(c => /[^\s.>]/.test(c.text)).map(c => c.t)))),
    };
    // เพลงที่ไม่มีกลองเบส → ใช้เสียงกลอง/ฉาบที่มี (เว้นช่วงไม่ให้ถี่เกิน)
    if (this.hits.kick.length < 8 && midi.drums.length) {
      const all = midi.drums.map(d => midi.tickToSec(d[0])).sort((x, y) => x - y);
      this.hits.kick = all.filter((x, i, arr) => !i || x - arr[i - 1] > 0.2);
    }
    this._hitPos = null;
    this.mascot = this.stage.querySelector('.mascot');
    this.melodyOn = opts.melody !== false;
    this.keyShift = opts.key || 0;
    this.onEnded = opts.onEnded || null;
    this._shown = [-1, -1];
    this.slots.forEach(s => { s.innerHTML = ''; });
    this.seq.loadNewSongList([{ binary: files.mid.slice(0), fileName: (lyr.title || 'song') + '.mid' }]);
    this.seq.currentTime = 0;
    this.seq.play();
    this._applyChannels();
    this.synth.setSystemParameter('keyShift', this.keyShift);
    this._startLoop();
  }

  _applyChannels() {
    if (!this.synth) return;
    for (let c = 0; c < 16; c++) {
      const ch = this.synth.midiChannels[c];
      if (ch && ch.setSystemParameter) ch.setSystemParameter('isMuted', c === this.melodyCh && !this.melodyOn);
    }
  }
  setMelody(on) { this.melodyOn = on; this._applyChannels(); }
  setKey(n) { this.keyShift = Math.max(-12, Math.min(12, n)); if (this.synth) this.synth.setSystemParameter('keyShift', this.keyShift); }
  setVolume(v) { if (this.gain) this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03); }
  get paused() { return !this.seq || this.seq.paused; }
  get currentTime() { return this.seq ? this.seq.currentTime : 0; }
  get duration() { return this.seq ? this.seq.duration : 0; }
  toggle() { if (!this.seq) return; if (this.seq.paused) { this.resume(); this.seq.play(); } else this.seq.pause(); }
  seek(delta) {
    if (!this.seq) return;
    const t = Math.max(0, Math.min((this.seq.duration || 0) - 1, this.seq.currentTime + delta));
    this.seq.currentTime = t; this._shown = [-1, -1];
    setTimeout(() => this._applyChannels(), 50);   // ค่าช่องอาจถูกรีเซ็ตตอนเลื่อน
    return t;
  }
  restart() { if (this.seq) { this.seq.currentTime = 0; this._shown = [-1, -1]; } }
  stop() {
    this._stopLoop(); this.onEnded = null;
    if (this.seq && !this.seq.paused) this.seq.pause();
    if (this.synth) this.synth.stopAll(true);
    this.slots.forEach(s => { s.innerHTML = ''; });
  }

  // ---------------- แสดงเนื้อร้อง (2 บรรทัดแบบ Nick: บนชิดซ้าย ล่างชิดขวา)
  _startLoop() { this._stopLoop(); const f = () => { this._render(); this._raf = requestAnimationFrame(f); }; this._raf = requestAnimationFrame(f); }
  _stopLoop() { cancelAnimationFrame(this._raf); }

  _lineHtml(line) {
    const spans = line.clusters.map(c => `<span>${c.text === ' ' ? '&nbsp;' : escapeHtml(c.text)}</span>`).join('');
    return `<div class="wrap"><div class="base">${spans}</div><div class="fill"><div class="inner">${spans}</div></div></div>`;
  }
  _render() {
    const tl = this.timeline; if (!tl.length || !this.seq) return;
    const t = this.seq.currentHighResolutionTime ?? this.seq.currentTime;
    this._dance(t);
    // บรรทัดปัจจุบัน = บรรทัดสุดท้ายที่เริ่มแล้ว
    let L = 0;
    for (let i = 0; i < tl.length; i++) { if (tl[i].start <= t) L = i; else break; }
    if (tl[0].start > t) L = 0;
    const want = [];
    want[L % 2] = L; want[(L + 1) % 2] = L + 1 < tl.length ? L + 1 : -1;
    for (let s = 0; s < 2; s++) {
      const slot = this.slots[s];
      if (this._shown[s] !== want[s]) {
        this._shown[s] = want[s];
        slot.innerHTML = want[s] >= 0 ? this._lineHtml(tl[want[s]]) : '';
        slot._pos = null;
      }
      const li = want[s];
      if (li < 0) continue;
      const line = tl[li], fill = slot.querySelector('.fill');
      if (!fill) continue;
      if (!slot._pos) {                      // ตำแหน่งแต่ละกลุ่มตัวอักษร (px)
        const sp = slot.querySelectorAll('.base span');
        slot._pos = [...sp].map(e => [e.offsetLeft, e.offsetLeft + e.offsetWidth]);
      }
      fill.style.width = wipeWidth(line, slot._pos, t) + 'px';
    }
  }
}

// ---------------------------------------------------------------- ตัวการ์ตูนเต้นตามเสียง
NcnPlayer.prototype._dance = function (t) {
  const el = this.mascot, h = this.hits;
  if (!el || !h || this.seq.paused) return;
  const find = arr => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) lo = m + 1; else hi = m; } return lo; };
  // เริ่มเพลง / เลื่อนเพลง → ตั้งตำแหน่งใหม่
  if (!this._hitPos || t < this._lastT - 0.05 || t > this._lastT + 1) {
    this._hitPos = { kick: find(h.kick), snare: find(h.snare), sing: find(h.sing) };
  }
  this._lastT = t;
  const fire = cls => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
  for (const k of ['kick', 'snare', 'sing']) {
    const arr = h[k]; let i = this._hitPos[k], hit = false;
    while (i < arr.length && arr[i] <= t) { i++; hit = true; }
    this._hitPos[k] = i;
    if (hit) fire('hit-' + k);
  }
  el.classList.toggle('drums', h.kick.length > 8);
  el.classList.toggle('snares', h.snare.length > 8);
};

function wipeWidth(line, pos, t) {
  const cl = line.clusters;
  if (!cl.length || t < cl[0].t) return 0;
  for (let i = 0; i < cl.length; i++) {
    const t0 = cl[i].t, t1 = i + 1 < cl.length ? cl[i + 1].t : line.end;
    if (t < t1 || i === cl.length - 1) {
      const span = Math.max(0.05, Math.min(t1 - t0, 1.2));     // ระบายภายในตัวอักษรอย่างนุ่มนวล
      const f = Math.max(0, Math.min(1, (t - t0) / span));
      const [l, r] = pos[i] || [0, 0];
      return l + (r - l) * f;
    }
  }
  return pos.length ? pos[pos.length - 1][1] : 0;
}
const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
