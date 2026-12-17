// Karaoke Web — หน้าเว็บ (ใช้แป้นพิมพ์ล้วน)
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const video = $('#video');
  const els = {
    idle: $('#idle'), sysmsg: $('#sysmsg'),
    loading: $('#loading'), loadingText: $('#loadingText'), loadingBar: $('#loadingBar'),
    nowbar: $('#nowbar'), nextbar: $('#nextbar'), paused: $('#pausedBadge'), osd: $('#osd'),
    search: $('#search'), q: $('#q'), searching: $('#searching'), results: $('#results'),
    queue: $('#queue'), qcount: $('#qcount'), suffixOpt: $('#suffixOpt'), help: $('#help'),
  };

  // ---------- เก็บค่า ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const settings = Object.assign({ suffix: true, defaultMusic: 'L', volume: 1, autoDelete: true }, store.get('karaoke.settings', {}));
  const saveSettings = () => store.set('karaoke.settings', settings);

  const state = {
    queue: store.get('karaoke.queue', []),
    current: null,
    local: [], yt: [], results: [], sel: 0,
    searchSeq: 0, statuses: {},
  };
  const saveQueue = () => store.set('karaoke.queue', state.queue);

  // ---------- เสียง: แยกช่องซ้าย/ขวา ด้วย Web Audio ----------
  // ดนตรีอยู่ช่องไหน: L = ซ้าย, R = ขวา, CUT = ตัดเสียงกลาง (สำหรับคลิปที่ไม่ได้แยกช่อง)
  const MUSIC = ['L', 'R', 'CUT'];
  const MUSIC_LABEL = { L: 'ดนตรีช่องซ้าย', R: 'ดนตรีช่องขวา', CUT: 'ตัดเสียงร้องกลาง' };
  // [LL, RL, LR, RR] :  ออกซ้าย = LL*L + RL*R ,  ออกขวา = LR*L + RR*R
  const MATRIX = { ST: [1, 0, 0, 1], L: [1, 0, 1, 0], R: [0, 1, 0, 1], CUT: [0.9, -0.9, 0.9, -0.9] };
  let ac = null, gains = null, master = null;

  function initAudio() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = new AC();
    const src = ac.createMediaElementSource(video);
    const split = ac.createChannelSplitter(2);
    const merge = ac.createChannelMerger(2);
    const g = () => ac.createGain();
    gains = { LL: g(), RL: g(), LR: g(), RR: g() };
    src.connect(split);
    split.connect(gains.LL, 0); split.connect(gains.LR, 0);
    split.connect(gains.RL, 1); split.connect(gains.RR, 1);
    gains.LL.connect(merge, 0, 0); gains.RL.connect(merge, 0, 0);
    gains.LR.connect(merge, 0, 1); gains.RR.connect(merge, 0, 1);
    master = ac.createGain();
    master.gain.value = settings.volume;
    merge.connect(master).connect(ac.destination);
    applyMode(currentAudio(), true);
  }

  // ค่าของแต่ละเพลง: { music: 'L'|'R'|'CUT', vocal: true|false } — จำแยกตามเพลง
  function audioFor(id) {
    const v = store.get('karaoke.voc.' + id, null);
    if (v) return v;
    const old = store.get('karaoke.mode.' + id, null); // ค่าจากเวอร์ชันก่อน
    if (old === 'ST') return { music: settings.defaultMusic, vocal: true };
    if (MUSIC.includes(old)) return { music: old, vocal: false };
    return { music: settings.defaultMusic, vocal: false };
  }
  const currentAudio = () => (state.current ? audioFor(state.current.id) : { music: settings.defaultMusic, vocal: false });
  const audioLabel = a => (a.vocal ? '🎤 มีเสียงร้อง' : `🎵 ไม่มีเสียงร้อง (${MUSIC_LABEL[a.music]})`);

  function applyMode(a, instant) {
    if (!gains || !a) return;
    const [w, x, y, z] = a.vocal ? MATRIX.ST : (MATRIX[a.music] || MATRIX.L);
    const t = ac.currentTime;
    const set = (node, v) => instant ? (node.gain.value = v) : node.gain.setTargetAtTime(v, t, 0.03);
    set(gains.LL, w); set(gains.RL, x); set(gains.LR, y); set(gains.RR, z);
  }

  function setAudio(a) {
    if (state.current) store.set('karaoke.voc.' + state.current.id, a);
    settings.defaultMusic = a.music; saveSettings();
    applyMode(a);
    osd(audioLabel(a));
    showNow();
  }
  // Tab: เปิด/ปิดเสียงร้อง
  function toggleVocal() {
    const a = currentAudio();
    setAudio({ ...a, vocal: !a.vocal });
  }
  // Shift+Tab: สลับว่าดนตรีอยู่ช่องไหน (ใช้เมื่อกดปิดเสียงร้องแล้วยังได้ยินเสียงร้อง)
  function cycleMusic() {
    const a = currentAudio();
    setAudio({ music: MUSIC[(MUSIC.indexOf(a.music) + 1) % MUSIC.length], vocal: false });
  }

  function changeVolume(delta) {
    settings.volume = Math.max(0, Math.min(2, Math.round((settings.volume + delta) * 10) / 10));
    saveSettings();
    if (master) master.gain.setTargetAtTime(settings.volume, ac.currentTime, 0.03);
    osd(`🔈 เสียง ${Math.round(settings.volume * 100)}%`);
  }

  // ---------- OSD / แถบสถานะ ----------
  let osdTimer, nowTimer;
  function osd(text, ms = 1600) {
    els.osd.textContent = text;
    els.osd.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => els.osd.classList.remove('show'), ms);
  }
  function showNow() {
    if (!state.current) return;
    els.nowbar.textContent = `♪ ${state.current.title}   ·   ${audioLabel(currentAudio())}`;
    els.nowbar.classList.remove('fade');
    clearTimeout(nowTimer);
    nowTimer = setTimeout(() => els.nowbar.classList.add('fade'), 6000);
  }
  function updateNextbar() {
    const n = state.queue[0];
    els.nextbar.textContent = n ? `ถัดไป: ${n.title}${state.queue.length > 1 ? `  (+${state.queue.length - 1})` : ''}` : '';
  }
  const showIdle = on => { els.idle.hidden = !on; };
  const fmtTime = s => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- คิว / เล่นเพลง ----------
  function prepare(item) {
    const p = new URLSearchParams({ title: item.title, channel: item.channel || '', duration: item.duration || '' });
    fetch(`/api/prepare/${item.id}?${p}`).then(r => r.json()).then(s => { state.statuses[item.id] = s; renderQueue(); }).catch(() => {});
  }

  function enqueue(r, now = false) {
    if (!r) return;
    const item = { id: r.id, title: r.title, channel: r.channel || '', duration: r.duration || 0 };
    prepare(item);
    if (now) {
      state.queue.unshift(item);
      saveQueue();
      osd('▶ เล่นทันที: ' + item.title);
      playNext();
    } else {
      state.queue.push(item);
      saveQueue();
      osd(`✔ จองแล้ว (คิวที่ ${state.queue.length}): ${item.title}`);
      if (!state.current) playNext();
    }
    renderQueue(); updateNextbar();
  }

  function removeLast() {
    const r = state.queue.pop();
    if (r) { saveQueue(); osd('🗑 ลบออกจากคิว: ' + r.title); renderQueue(); updateNextbar(); }
    else osd('คิวว่าง');
  }
  function clearQueue() {
    if (!state.queue.length) return osd('คิวว่าง');
    state.queue = []; saveQueue(); renderQueue(); updateNextbar(); osd('🗑 ล้างคิวทั้งหมดแล้ว');
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function waitReady(item) {
    for (;;) {
      if (state.current !== item) return null;
      let s;
      try { s = await fetch(`/api/prepare/${item.id}?` + new URLSearchParams({ title: item.title })).then(r => r.json()); }
      catch { s = { status: 'downloading', progress: 0 }; }
      if (state.current !== item) return null;
      if (s.status === 'ready') return true;
      if (s.status === 'error') return s.error || 'error';
      els.loading.hidden = false;
      els.loadingText.textContent = `กำลังเตรียมเพลง: ${item.title}  (${s.progress || 0}%)`;
      els.loadingBar.style.width = (s.progress || 0) + '%';
      await sleep(800);
    }
  }

  // ---------- ลบเพลงออกจากเครื่อง ----------
  async function deleteSong(id, quiet) {
    try {
      const r = await fetch('/api/media/' + id, { method: 'DELETE' }).then(r => r.json());
      delete state.statuses[id];
      if (!quiet) osd(r.ok ? '🗑 ลบเพลงออกจากเครื่องแล้ว' : '⚠ ลบไม่สำเร็จ: ' + (r.error || ''), 2000);
      return r.ok;
    } catch { if (!quiet) osd('⚠ ติดต่อเซิร์ฟเวอร์ไม่ได้'); return false; }
  }
  // ลบเพลงที่ร้องจบแล้ว ถ้าเปิดลบอัตโนมัติ และเพลงนั้นไม่ได้อยู่ในคิวอีก
  function autoDeleteAfterPlay(item) {
    if (!settings.autoDelete || !item) return;
    if (state.queue.some(q => q.id === item.id) || state.current?.id === item.id) return;
    setTimeout(() => deleteSong(item.id, true), 1500);
  }
  function toggleAutoDelete() {
    settings.autoDelete = !settings.autoDelete; saveSettings();
    osd(settings.autoDelete ? '🗑 ร้องจบแล้วลบเพลงออกจากเครื่องอัตโนมัติ: เปิด' : '💾 เก็บเพลงไว้ในเครื่อง (ลบอัตโนมัติ: ปิด)', 2600);
  }
  let clearArmed = 0;
  async function clearCache() {
    if (Date.now() - clearArmed > 3000) {
      clearArmed = Date.now();
      try {
        const c = await fetch('/api/cache').then(r => r.json());
        osd(`มีเพลงในเครื่อง ${c.count} เพลง (${(c.bytes / 1048576).toFixed(0)} MB) — กด F8 อีกครั้งเพื่อลบทั้งหมด`, 3000);
      } catch { osd('กด F8 อีกครั้งเพื่อลบเพลงในเครื่องทั้งหมด', 3000); }
      return;
    }
    clearArmed = 0;
    const keep = [state.current?.id, ...state.queue.map(q => q.id)].filter(Boolean).join(',');
    try {
      const r = await fetch('/api/cache/clear?keep=' + keep, { method: 'POST' }).then(r => r.json());
      osd(`🗑 ลบเพลงในเครื่องแล้ว ${r.deleted} เพลง (เก็บเพลงในคิวไว้)`, 2600);
    } catch { osd('⚠ ติดต่อเซิร์ฟเวอร์ไม่ได้'); }
  }
  async function deleteSelected() {
    const r = state.results[state.sel];
    if (!r || !r.cached) return osd('เพลงนี้ไม่ได้อยู่ในเครื่อง');
    if (state.current?.id === r.id) return osd('ลบเพลงที่กำลังเล่นไม่ได้');
    if (await deleteSong(r.id)) {
      state.local = state.local.filter(x => x.id !== r.id);
      state.yt = state.yt.map(x => (x.id === r.id ? { ...x, cached: false } : x));
      mergeResults();
    }
  }

  async function playNext() {
    const prev = state.current;
    const item = state.queue.shift();
    saveQueue(); renderQueue(); updateNextbar();
    els.paused.hidden = true;
    if (!item) {
      state.current = null;
      video.pause(); video.removeAttribute('src'); video.load();
      autoDeleteAfterPlay(prev);
      els.loading.hidden = true;
      els.nowbar.classList.add('fade');
      showIdle(true);
      return;
    }
    state.current = item;
    showIdle(false);
    video.pause(); video.removeAttribute('src'); video.load();   // ปล่อยไฟล์เดิมก่อนลบ
    autoDeleteAfterPlay(prev);
    applyMode(audioFor(item.id), true);
    const ok = await waitReady(item);
    if (ok === null) return;             // ถูกข้ามระหว่างโหลด
    els.loading.hidden = true;
    if (ok !== true) {
      osd('⚠ โหลดเพลงไม่สำเร็จ ข้ามไปเพลงถัดไป', 3000);
      console.warn(ok);
      return playNext();
    }
    video.src = '/media/' + item.id;
    try { await video.play(); } catch { osd('กด Space เพื่อเริ่มเล่น', 3000); }
    showNow();
    updateMediaSession();
  }

  function skip() {
    if (!state.current && !state.queue.length) return osd('ไม่มีเพลงในคิว');
    osd('⏭ เพลงถัดไป');
    playNext();
  }

  function togglePause() {
    if (!state.current) {
      if (state.queue.length) return playNext();
      return osd('ยังไม่มีเพลง — พิมพ์ชื่อเพลงเพื่อค้นหา');
    }
    if (!video.src) return;
    if (video.paused) { video.play(); els.paused.hidden = true; osd('▶ เล่นต่อ', 900); }
    else { video.pause(); els.paused.hidden = false; }
  }

  function seek(sec) {
    if (!state.current || !video.duration) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + sec));
    osd(`${sec > 0 ? '⏩' : '⏪'} ${fmtTime(video.currentTime) || '0:00'} / ${fmtTime(video.duration)}`, 900);
  }

  video.addEventListener('ended', () => playNext());
  video.addEventListener('error', () => {
    if (!state.current || !video.getAttribute('src')) return;
    osd('⚠ เล่นไฟล์นี้ไม่ได้ ข้ามไปเพลงถัดไป', 3000);
    playNext();
  });

  // ปุ่มมัลติมีเดียบนคีย์บอร์ด (Play/Pause, Next)
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !state.current) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: state.current.title, artist: state.current.channel });
  }
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', togglePause);
    navigator.mediaSession.setActionHandler('pause', togglePause);
    navigator.mediaSession.setActionHandler('nexttrack', skip);
  }

  // ---------- สถานะดาวน์โหลดของคิว ----------
  setInterval(async () => {
    const ids = state.queue.map(i => i.id).filter(id => state.statuses[id]?.status !== 'ready');
    if (!ids.length) return;
    try {
      const s = await fetch('/api/status?ids=' + ids.join(',')).then(r => r.json());
      Object.assign(state.statuses, s);
      // เพลงที่ยังไม่เคยสั่งโหลด (เช่น คิวค้างจากครั้งก่อน) ให้สั่งโหลด
      for (const item of state.queue) if (s[item.id]?.status === 'none') prepare(item);
      if (!els.search.hidden) renderQueue();
    } catch { /* ignore */ }
  }, 1500);

  function renderQueue() {
    els.qcount.textContent = state.queue.length;
    els.queue.innerHTML = state.queue.length
      ? state.queue.map(i => {
        const s = state.statuses[i.id] || {};
        const st = s.status === 'ready' ? '<span class="st ok">✔ พร้อมเล่น</span>'
          : s.status === 'error' ? '<span class="st err">⚠ โหลดไม่สำเร็จ</span>'
          : s.status === 'downloading' ? `<span class="st">⬇ กำลังโหลด ${s.progress || 0}%</span>`
          : '<span class="st">⏳ รอโหลด</span>';
        return `<li>${esc(i.title)}${st}</li>`;
      }).join('')
      : '<div class="empty">ยังไม่มีเพลงในคิว</div>';
  }

  // ---------- ค้นหา ----------
  let searchTimer = null, autoHideTimer = null;

  function openSearch(initial) {
    els.search.hidden = false;
    els.help.hidden = true;
    els.q.value = initial || '';
    els.q.focus();
    renderSuffix(); renderQueue();
    if (initial) onInput(); else { state.local = []; state.yt = []; mergeResults(); loadLibrary(''); }
    resetAutoHide();
  }
  function closeSearch() {
    els.search.hidden = true;
    clearTimeout(searchTimer); searchTimer = null;
    clearTimeout(autoHideTimer);
    focusCatcher();
  }
  function resetAutoHide() {
    clearTimeout(autoHideTimer);
    // ถ้ามีเพลงกำลังเล่น ปิดช่องค้นหาเองเมื่อไม่ได้พิมพ์ 20 วินาที
    autoHideTimer = setTimeout(() => { if (state.current && !video.paused) closeSearch(); }, 20000);
  }
  function renderSuffix() {
    els.suffixOpt.textContent = settings.suffix
      ? '✅ เติมคำว่า "karaoke" ต่อท้ายคำค้นอัตโนมัติ (F2 ปิด)'
      : '⬜ ค้นตามที่พิมพ์ตรง ๆ (F2 เปิดการเติม "karaoke")';
  }

  function onInput() {
    resetAutoHide();
    clearTimeout(searchTimer);
    const q = els.q.value.trim();
    state.searchError = '';
    if (!q) { state.yt = []; loadLibrary(''); return; }
    loadLibrary(q);
    searchTimer = setTimeout(() => searchYT(q), 700);
  }

  async function loadLibrary(q) {
    try {
      const r = await fetch('/api/library?q=' + encodeURIComponent(q)).then(r => r.json());
      if (els.q.value.trim() !== q) return;
      state.local = r.results || [];
      mergeResults();
    } catch { /* ignore */ }
  }

  async function searchYT(q) {
    searchTimer = null;
    const seq = ++state.searchSeq;
    els.searching.hidden = false;
    try {
      const r = await fetch('/api/search?' + new URLSearchParams({ q, suffix: settings.suffix ? 1 : 0 })).then(r => r.json());
      if (seq !== state.searchSeq) return;
      state.searchError = r.error ? friendlyError(r.error) : '';
      state.yt = r.error ? [] : (r.results || []);
    } catch {
      if (seq === state.searchSeq) { state.searchError = 'ติดต่อเซิร์ฟเวอร์ไม่ได้ — หน้าต่าง start.bat ยังเปิดอยู่ไหม?'; state.yt = []; }
    } finally {
      if (seq === state.searchSeq) { els.searching.hidden = true; mergeResults(); }
    }
  }

  function friendlyError(msg) {
    msg = String(msg);
    if (/ENOENT/.test(msg)) return 'ไม่พบโปรแกรม yt-dlp ในเครื่อง — ติดตั้งตาม README แล้วเปิด start.bat ใหม่';
    if (/not a bot|Sign in/i.test(msg)) return 'YouTube ขอให้ยืนยันตัวตน — ตั้งค่า YTDLP_EXTRA_ARGS=--cookies-from-browser chrome (ดู README)';
    return 'ค้นหาไม่สำเร็จ: ' + msg.slice(0, 160);
  }

  function mergeResults() {
    const seen = new Set(state.local.map(r => r.id));
    const prevId = state.results[state.sel]?.id;
    state.results = [...state.local, ...state.yt.filter(r => !seen.has(r.id))];
    const keep = state.results.findIndex(r => r.id === prevId);
    state.sel = keep >= 0 && els.q.value.trim() ? keep : 0;
    renderResults();
  }

  function renderResults() {
    if (!state.results.length) {
      els.results.innerHTML = `<div class="empty">${els.q.value.trim() ? (!els.searching.hidden || searchTimer ? 'กำลังค้นหา…' : (state.searchError ? '⚠ ' + esc(state.searchError) : 'ไม่พบเพลง')) : 'พิมพ์ชื่อเพลงหรือศิลปิน'}</div>`;
      return;
    }
    els.results.innerHTML = state.results.map((r, i) => `
      <li class="${i === state.sel ? 'sel' : ''}">
        <img src="${esc(r.thumb)}" alt="" loading="lazy">
        <div>
          <div class="t">${esc(r.title)}</div>
          <div class="m">${r.cached ? '<span class="badge">มีในเครื่อง</span>' : ''}${esc(fmtTime(r.duration))} ${r.channel ? '· ' + esc(r.channel) : ''}</div>
        </div>
      </li>`).join('');
    els.results.children[state.sel]?.scrollIntoView({ block: 'nearest' });
  }

  function moveSel(d) {
    if (!state.results.length) return;
    state.sel = (state.sel + d + state.results.length) % state.results.length;
    renderResults();
  }

  function onEnter(now) {
    if (searchTimer) {                 // ยังไม่ได้ค้นจาก YouTube → ค้นทันที
      const q = els.q.value.trim();
      if (!state.results.length) { searchYT(q); return; }
    }
    if (!state.results.length) return;
    enqueue(state.results[state.sel], now);
    closeSearch();
  }

  els.q.addEventListener('input', onInput);

  // ช่องรับพิมพ์ที่มองไม่เห็น: ถ้าตัวอักษรเข้ามาโดยไม่ผ่าน keydown (เช่น IME) ก็เปิดช่องค้นหาให้
  const catcher = $('#catch');
  const focusCatcher = () => { if (els.search.hidden) catcher.focus({ preventScroll: true }); };
  catcher.addEventListener('input', () => {
    const v = catcher.value; catcher.value = '';
    if (v.trim() && els.search.hidden) openSearch(v);
  });
  catcher.addEventListener('blur', () => setTimeout(focusCatcher, 0));
  window.addEventListener('focus', focusCatcher);

  // ---------- แป้นพิมพ์ ----------
  document.addEventListener('keydown', e => {
    if (e.isComposing) return;
    initAudio();
    document.body.classList.remove('mouse');
    const k = e.key;

    if (k === 'F1') { e.preventDefault(); els.help.hidden = !els.help.hidden; if (!els.help.hidden) closeSearch(); return; }
    if (k === 'F11') return; // ให้เบราว์เซอร์เต็มจอ
    if (!els.help.hidden && k === 'Escape') { els.help.hidden = true; return; }

    // ---- ตอนช่องค้นหาเปิดอยู่ ----
    if (!els.search.hidden) {
      resetAutoHide();
      switch (k) {
        case 'Escape': e.preventDefault(); closeSearch(); return;
        case 'ArrowDown': e.preventDefault(); moveSel(1); return;
        case 'ArrowUp': e.preventDefault(); moveSel(-1); return;
        case 'PageDown': e.preventDefault(); moveSel(5); return;
        case 'PageUp': e.preventDefault(); moveSel(-5); return;
        case 'Enter': e.preventDefault(); onEnter(e.ctrlKey || e.metaKey || e.shiftKey); return;
        case 'Tab': e.preventDefault(); e.shiftKey ? cycleMusic() : toggleVocal(); return;
        case 'Delete': if (e.shiftKey) { e.preventDefault(); deleteSelected(); } return;
        case 'F6': e.preventDefault(); toggleAutoDelete(); return;
        case 'F8': e.preventDefault(); clearCache(); return;
        case 'F2': e.preventDefault(); settings.suffix = !settings.suffix; saveSettings(); renderSuffix(); if (els.q.value.trim()) searchYT(els.q.value.trim()); return;
        case 'F4': e.preventDefault(); clearQueue(); renderQueue(); return;
        case 'End': if (e.ctrlKey) { e.preventDefault(); skip(); } return;
      }
      if (e.ctrlKey && k === 'ArrowRight') { e.preventDefault(); skip(); return; }
      if (document.activeElement !== els.q) els.q.focus();
      return;
    }

    // ---- ตอนดูวิดีโอ (ช่องค้นหาปิด) ----
    if (e.ctrlKey && k === 'ArrowRight') { e.preventDefault(); skip(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (k) {
      case ' ': e.preventDefault(); togglePause(); return;
      case 'Tab': e.preventDefault(); e.shiftKey ? cycleMusic() : toggleVocal(); return;
      case 'F6': e.preventDefault(); toggleAutoDelete(); return;
      case 'F8': e.preventDefault(); clearCache(); return;
      case 'End': e.preventDefault(); skip(); return;
      case 'Home': e.preventDefault(); if (state.current && video.src) { video.currentTime = 0; osd('⏮ เริ่มเพลงใหม่'); } return;
      case 'ArrowLeft': e.preventDefault(); seek(-5); return;
      case 'ArrowRight': e.preventDefault(); seek(5); return;
      case 'ArrowUp': case '+': case '=': e.preventDefault(); changeVolume(0.1); return;
      case 'ArrowDown': case '-': e.preventDefault(); changeVolume(-0.1); return;
      case 'Enter': e.preventDefault(); openSearch(''); return;
      case 'Delete': e.preventDefault(); removeLast(); return;
      case 'F4': e.preventDefault(); clearQueue(); return;
      case 'Escape': return;
    }
    if (k.length === 1) {                  // พิมพ์ตัวอักษร (ไทย/อังกฤษ/ตัวเลข) → เปิดช่องค้นหาทันที
      e.preventDefault();
      openSearch(k);
    }
  });

  // เมาส์ยังใช้ได้ถ้าจำเป็น (คลิกเลือกผลค้นหา)
  document.addEventListener('mousemove', () => document.body.classList.add('mouse'));
  document.addEventListener('click', () => initAudio());
  els.results.addEventListener('click', e => {
    const li = e.target.closest('li'); if (!li) return;
    state.sel = [...els.results.children].indexOf(li);
    onEnter(false);
  });

  // ---------- เริ่มต้น ----------
  fetch('/api/info').then(r => r.json()).then(info => {
    const msg = [];
    if (!info.ytdlp) msg.push('⚠ ไม่พบ yt-dlp บนเซิร์ฟเวอร์ — ค้นหา/โหลดเพลงจาก YouTube ไม่ได้ (ดู README)');
    if (!info.ffmpeg) msg.push('ℹ ไม่พบ ffmpeg — วิดีโอจะเป็นความละเอียดต่ำ');
    els.sysmsg.innerHTML = msg.map(esc).join('<br>');
  }).catch(() => {});

  renderQueue(); updateNextbar(); focusCatcher();
  if (state.queue.length) {
    osd(`มีเพลงค้างในคิว ${state.queue.length} เพลง — กด Space เพื่อเริ่ม`, 4000);
    state.queue.forEach(prepare);
  }
})();
