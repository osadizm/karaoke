// สร้างอัตโนมัติจาก src/app.js (node build.mjs) — แก้ที่ src/ แทน
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
(() => {
  "use strict";
  const dynImport = (p) => window.__dynImport ? window.__dynImport(p) : Promise.reject(new Error("เบราว์เซอร์นี้ไม่รองรับ"));
  const QS = new URLSearchParams(location.search);
  const CAST_RX = QS.get("cast") === "1";
  const isTV = /Tizen|SMART-TV|SmartTV|Web0S|NetCast|HbbTV|BRAVIA|AFT|CrKey/i.test(navigator.userAgent);
  const $ = (s) => {
    const el = document.querySelector(s);
    if (el) return el;
    console.warn("ไม่พบองค์ประกอบ " + s + " — index.html อาจยังเป็นเวอร์ชันเก่า");
    return document.createElement("div");
  };
  const els = {
    idle: $("#idle"),
    nowbar: $("#nowbar"),
    nextbar: $("#nextbar"),
    paused: $("#pausedBadge"),
    osd: $("#osd"),
    search: $("#search"),
    q: $("#q"),
    searching: $("#searching"),
    results: $("#results"),
    queue: $("#queue"),
    qcount: $("#qcount"),
    suffixOpt: $("#suffixOpt"),
    help: $("#help"),
    settings: $("#settings"),
    apiKey: $("#apiKey"),
    catcher: $("#catch"),
    toolbar: $("#toolbar"),
    tbKeyboard: $("#tbKeyboard"),
    tapHint: $("#tapHint")
  };
  const isTouch = isTV || navigator.maxTouchPoints > 0 || "ontouchstart" in window;
  if (isTouch) document.body.classList.add("touch");
  if (isTV) document.body.classList.add("tv");
  if (isTouch) {
    const h = document.querySelector("#idle .hint");
    if (h) h.innerHTML = "แตะปุ่ม <b>⌨️</b> ทางขวาเพื่อค้นหาเพลง แล้วแตะชื่อเพลงเพื่อจอง";
  }
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v == null ? d : JSON.parse(v);
      } catch (e) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (e) {
      }
    }
  };
  const settings = Object.assign({ suffix: true, volume: 80, apiKey: "" }, store.get("karaoke.web.settings", {}));
  const saveSettings = () => store.set("karaoke.web.settings", settings);
  const CFG = window.KARAOKE_CONFIG || {};
  const apiKey = () => settings.apiKey || CFG.apiKey || "";
  const searchUrl = () => (CFG.searchUrl || "").replace(/\/+$/, "");
  const state = {
    queue: CAST_RX ? [] : store.get("karaoke.web.queue", []),
    history: store.get("karaoke.web.history", []),
    // เพลงที่เคยจอง — ค้นได้ทันทีโดยไม่เสียโควตา
    current: null,
    local: [],
    yt: [],
    results: [],
    sel: 0,
    searchSeq: 0,
    lastSearched: ""
  };
  const saveQueue = () => {
    if (!CAST_RX) store.set("karaoke.web.queue", state.queue);
  };
  function remember(item) {
    state.history = [item, ...state.history.filter((h) => h.id !== item.id)].slice(0, 500);
    store.set("karaoke.web.history", state.history);
  }
  let osdTimer, nowTimer;
  function osd(text, ms = 1600) {
    els.osd.textContent = text;
    els.osd.classList.add("show");
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => els.osd.classList.remove("show"), ms);
  }
  function showNow() {
    if (!state.current) return;
    els.nowbar.textContent = "♪ ".concat(state.current.title);
    els.nowbar.classList.remove("fade");
    clearTimeout(nowTimer);
    nowTimer = setTimeout(() => els.nowbar.classList.add("fade"), 6e3);
  }
  function updateNextbar() {
    const n = state.queue[0];
    els.nextbar.textContent = n ? "ถัดไป: ".concat(n.title).concat(state.queue.length > 1 ? "  (+".concat(state.queue.length - 1, ")") : "") : "";
  }
  const fmtTime = (s) => s ? "".concat(Math.floor(s / 60), ":").concat(("0" + Math.floor(s % 60)).slice(-2)) : "";
  const esc = (s) => String(s != null ? s : "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const decode = (s) => new DOMParser().parseFromString(String(s != null ? s : ""), "text/html").documentElement.textContent;
  let player = null, playerReady = false, pendingId = null;
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player("player", {
      width: "100%",
      height: "100%",
      playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, rel: 0, playsinline: 1, cc_load_policy: 0, cc_lang_pref: "none" },
      events: {
        onReady: () => {
          playerReady = true;
          player.setVolume(settings.volume);
          if (pendingId) {
            player.loadVideoById(pendingId);
            pendingId = null;
          }
        },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.ENDED) {
            if (!isNcn(state.current)) playNext();
          } else if (e.data === YT.PlayerState.PLAYING) {
            els.paused.hidden = true;
            hideCaptions();
            setNeedTap(false);
            broadcast();
          } else if (e.data === YT.PlayerState.PAUSED) broadcast();
        },
        // YouTube โหลดโมดูลคำบรรยายทีหลัง → ปิดอีกครั้งเมื่อมันโหลด
        onApiChange: hideCaptions,
        onError: (e) => {
          const why = e.data === 101 || e.data === 150 ? "เจ้าของคลิปไม่อนุญาตให้เล่นนอก YouTube" : "เล่นคลิปนี้ไม่ได้";
          osd("⚠ ".concat(why, " — ข้ามไปเพลงถัดไป"), 3e3);
          if (!isNcn(state.current)) setTimeout(playNext, 1200);
        }
      }
    });
  };
  function hideCaptions() {
    if (!playerReady) return;
    for (const m of ["captions", "cc"]) {
      try {
        player.unloadModule(m);
      } catch (e) {
      }
    }
    try {
      player.setOption("captions", "track", {});
    } catch (e) {
    }
  }
  function loadVideo(id) {
    setNeedTap(false);
    if (playerReady) player.loadVideoById(id);
    else pendingId = id;
    const item = state.current;
    setTimeout(() => {
      if (state.current !== item || !playerReady) return;
      const st = player.getPlayerState();
      if (st !== YT.PlayerState.PLAYING && st !== YT.PlayerState.BUFFERING && st !== YT.PlayerState.PAUSED) setNeedTap(true);
    }, 3500);
  }
  function setNeedTap(on) {
    document.body.classList.toggle("needtap", on);
    els.tapHint.hidden = !on;
  }
  const isPlaying = () => playerReady && player.getPlayerState() === YT.PlayerState.PLAYING;
  const isNcn = (it) => !!it && it.src === "ncn";
  const ncn = { lib: null, libP: null, player: null, files: /* @__PURE__ */ new Map(), perm: null };
  const ncnStage = $("#ncnStage"), ncnPermBox = $("#ncnPerm"), ncnOpt = $("#ncnOpt");
  const NCN_OK = "showDirectoryPicker" in window && !!window.__dynImport;
  function ncnLib() {
    if (!NCN_OK) return Promise.resolve(null);
    if (!ncn.libP) ncn.libP = dynImport("./ncn-lib.js").then(async (m) => {
      const l = new m.NcnLibrary();
      await l.load();
      ncn.lib = l;
      return l;
    });
    return ncn.libP;
  }
  function ncnPlayer() {
    if (!ncn.player) ncn.player = dynImport("./ncn.js").then((m) => new m.NcnPlayer(ncnStage));
    return ncn.player;
  }
  function renderNcnOpt() {
    if (!ncnOpt) return;
    ncnOpt.hidden = !NCN_OK;
    const n = ncn.lib ? ncn.lib.index.length : 0;
    const ib = $("#ncnIdleBtn");
    if (ib) ib.textContent = n ? "🎹 คลังเพลง Nick: ".concat(n.toLocaleString(), " เพลง (คลิกเพื่ออัปเดต)") : "🎹 เชื่อมคลังเพลง Nick Karaoke ในเครื่อง (F8)";
    ncnOpt.textContent = n ? "🎹 คลังเพลง Nick Karaoke ในเครื่อง: ".concat(n.toLocaleString(), " เพลง (F8 อัปเดตรายชื่อ · Shift+F8 เปลี่ยนโฟลเดอร์)") : "🎹 กด F8 หรือ F10 (หรือคลิกที่นี่) เพื่อเชื่อมคลังเพลง Nick Karaoke ในเครื่อง";
  }
  async function connectNcn(changeFolder) {
    const lib = await ncnLib();
    if (!lib) return osd("เลือกโฟลเดอร์ได้เฉพาะ Chrome / Edge บนคอมพิวเตอร์", 3500);
    const prog = (d, t) => osd(t ? "📂 กำลังอ่านรายชื่อเพลง ".concat(d.toLocaleString(), " / ").concat(t.toLocaleString()) : "📂 กำลังค้นไฟล์เพลง…", 12e4);
    try {
      if (!changeFolder && lib.root && lib.index.length && await lib.ensurePermission(true)) {
        const r = await lib.scan(prog, false);
        osd("✔ คลังเพลง Nick: ".concat(r.total.toLocaleString(), " เพลง (เพิ่มใหม่ ").concat(r.added, ")"), 3e3);
      } else {
        const n = await lib.pick(prog);
        osd("✔ เชื่อมคลังเพลง Nick แล้ว ".concat(n.toLocaleString(), " เพลง — พิมพ์ชื่อเพลงเพื่อค้นหาได้เลย"), 4e3);
      }
    } catch (e) {
      osd(e.name === "AbortError" ? "ยกเลิกแล้ว" : "⚠ " + e.message, e.name === "AbortError" ? 900 : 5e3);
    }
    renderNcnOpt();
    if (!els.search.hidden) searchLocal(els.q.value.trim());
  }
  async function ncnPrepare(item, interactive) {
    try {
      const lib = await ncnLib();
      if (!lib || !lib.root) return;
      if (await lib.ensurePermission(interactive)) {
        if (!ncn.files.has(item.id)) ncn.files.set(item.id, await lib.read(item.id.slice(4)));
      }
      if (interactive) (await ncnPlayer()).init().catch(() => {
      });
    } catch (e) {
      console.warn("ncn prepare", e);
    }
  }
  function askNcnPermission() {
    return new Promise((resolve) => {
      ncn.perm = resolve;
      ncnPermBox.hidden = false;
    });
  }
  async function grantNcnPermission() {
    const lib = await ncnLib();
    const ok = lib && await lib.ensurePermission(true);
    if (ok && ncn.perm) {
      ncnPermBox.hidden = true;
      const r = ncn.perm;
      ncn.perm = null;
      r();
    } else if (!ok) osd("ยังไม่ได้รับอนุญาตให้อ่านโฟลเดอร์เพลง", 2e3);
  }
  ncnPermBox.addEventListener("click", grantNcnPermission);
  const KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const ALIAS = { Db: "C#", "D#": "Eb", Gb: "F#", "G#": "Ab", "A#": "Bb", Cb: "B", Fb: "E", "E#": "F", "B#": "C" };
  function keyName(orig, shift) {
    const m = /^([A-G][#b]?)(m?)/.exec(orig || "");
    if (!m) return shift ? (shift > 0 ? "+" : "") + shift : "เดิม";
    const i = KEYS.indexOf(ALIAS[m[1]] || m[1]);
    return i < 0 ? orig : KEYS[(i + shift + 120) % 12] + m[2];
  }
  async function ncnStatus(flash) {
    const p = ncn.player && await ncn.player;
    const it = state.current;
    if (!p || !isNcn(it)) return;
    const k = p.keyShift, ks = "คีย์ ".concat(keyName(it.key, k)).concat(k ? " (".concat(k > 0 ? "+" : "").concat(k, ")") : "");
    const mel = p.melodyCh < 0 ? "ไม่มีทำนองนำ" : "ทำนองนำ: ".concat(p.melodyOn ? "เปิด" : "ปิด");
    $("#ncnStatus").textContent = "".concat(ks, " · ").concat(mel);
    if (flash) osd(flash === "key" ? "🎼 " + ks : p.melodyCh < 0 ? "🎤 เพลงนี้ไม่มีช่องทำนองนำให้ปิด" : "🎤 ".concat(mel), 1500);
    broadcast();
  }
  async function ncnKey(d) {
    const p = ncn.player && await ncn.player;
    if (!p || !isNcn(state.current)) return;
    p.setKey(p.keyShift + d);
    store.set("karaoke.web.ncnkey." + state.current.id, p.keyShift);
    ncnStatus("key");
  }
  async function ncnMelody() {
    const p = ncn.player && await ncn.player;
    if (!p || !isNcn(state.current)) return;
    if (p.melodyCh >= 0) {
      p.setMelody(!p.melodyOn);
      settings.ncnMelody = p.melodyOn;
      saveSettings();
    }
    ncnStatus("melody");
  }
  function stopNcn() {
    document.body.classList.remove("ncn");
    ncnStage.hidden = true;
    ncnPermBox.hidden = true;
    ncn.perm = null;
    if (ncn.player) ncn.player.then((p) => p.stop()).catch(() => {
    });
  }
  async function playNcn(item) {
    document.body.classList.add("ncn");
    ncnStage.hidden = false;
    setNeedTap(false);
    $("#ncnTitle").textContent = item.title;
    $("#ncnArtist").textContent = item.channel || "";
    $("#ncnStatus").textContent = "กำลังเตรียมเพลง…";
    try {
      let files = ncn.files.get(item.id);
      if (!files && CAST_RX) {
        const r = await castAsk({ t: "ncnRead", id: item.id });
        files = { mid: b64ToBuf(r.mid), lyr: b64ToBuf(r.lyr), cur: b64ToBuf(r.cur) };
      }
      if (!files) {
        const lib = await ncnLib();
        if (!lib || !lib.root) throw new Error("ยังไม่ได้เชื่อมคลังเพลง Nick ในเครื่องนี้ (กด F10)");
        if (!await lib.ensurePermission(false)) {
          await askNcnPermission();
          if (state.current !== item) return;
        }
        files = await lib.read(item.id.slice(4));
      }
      ncn.files.delete(item.id);
      const p = await ncnPlayer();
      if (state.current !== item) return;
      await p.play(files, {
        key: store.get("karaoke.web.ncnkey." + item.id, 0),
        melody: settings.ncnMelody !== false,
        onProgress: (t) => osd(t, 15e3),
        onEnded: () => {
          if (state.current === item) playNext();
        }
      });
      if (state.current !== item) {
        p.stop();
        return;
      }
      els.osd.classList.remove("show");
      p.setVolume(settings.volume / 100);
      const bpm = p.song && p.song.midi && p.song.midi.bpm;
      if (bpm > 20 && bpm < 400) document.documentElement.style.setProperty("--beat", (60 / bpm).toFixed(3) + "s");
      ncnStatus();
      showNow();
      broadcast();
    } catch (e) {
      console.error(e);
      osd("⚠ เล่นเพลง Nick ไม่ได้: " + e.message, 4e3);
      setTimeout(() => {
        if (state.current === item) playNext();
      }, 3e3);
    }
  }
  function enqueue(r, now = false) {
    if (!r) return;
    const item = { id: r.id, title: r.title, channel: r.channel || "", duration: r.duration || 0, thumb: r.thumb || "" };
    if (isNcn(r)) {
      item.src = "ncn";
      item.key = r.key || "";
      ncnPrepare(item, !r.fromRemote);
    }
    remember(item);
    if (now) {
      state.queue.unshift(item);
      osd("▶ เล่นทันที: " + item.title);
      saveQueue();
      playNext();
    } else {
      state.queue.push(item);
      saveQueue();
      osd("✔ จองแล้ว (คิวที่ ".concat(state.queue.length, "): ").concat(item.title));
      if (!state.current) playNext();
    }
    renderQueue();
    updateNextbar();
  }
  function playNext() {
    const item = state.queue.shift();
    saveQueue();
    renderQueue();
    updateNextbar();
    els.paused.hidden = true;
    if (!item) {
      state.current = null;
      if (playerReady) player.stopVideo();
      stopNcn();
      els.nowbar.classList.add("fade");
      els.idle.hidden = false;
      broadcast();
      return;
    }
    state.current = item;
    els.idle.hidden = true;
    if (isNcn(item)) {
      if (playerReady) player.stopVideo();
      stopNcn();
      playNcn(item);
    } else {
      stopNcn();
      loadVideo(item.id);
    }
    showNow();
    broadcast();
  }
  function skip() {
    if (!state.current && !state.queue.length) return osd("ไม่มีเพลงในคิว");
    osd("⏭ เพลงถัดไป");
    playNext();
  }
  function togglePause() {
    if (!state.current) {
      if (state.queue.length) return playNext();
      return osd("ยังไม่มีเพลง — พิมพ์ชื่อเพลงเพื่อค้นหา");
    }
    if (isNcn(state.current)) {
      if (!ncn.player) return;
      ncn.player.then((p) => {
        p.toggle();
        els.paused.hidden = !p.paused;
        if (!p.paused) osd("▶ เล่นต่อ", 900);
        broadcast();
      });
      return;
    }
    if (!playerReady) return;
    if (isPlaying()) {
      player.pauseVideo();
      els.paused.hidden = false;
    } else {
      player.playVideo();
      els.paused.hidden = true;
      osd("▶ เล่นต่อ", 900);
    }
  }
  function seek(sec) {
    if (isNcn(state.current)) {
      if (ncn.player) ncn.player.then((p) => {
        const t2 = p.seek(sec) || 0;
        osd("".concat(sec > 0 ? "⏩" : "⏪", " ").concat(fmtTime(t2) || "0:00", " / ").concat(fmtTime(p.duration)), 900);
      });
      return;
    }
    if (!state.current || !playerReady) return;
    const dur = player.getDuration() || 0;
    const t = Math.max(0, Math.min(dur - 1, player.getCurrentTime() + sec));
    player.seekTo(t, true);
    osd("".concat(sec > 0 ? "⏩" : "⏪", " ").concat(fmtTime(t) || "0:00", " / ").concat(fmtTime(dur)), 900);
  }
  function changeVolume(delta) {
    settings.volume = Math.max(0, Math.min(100, settings.volume + delta));
    saveSettings();
    if (playerReady) player.setVolume(settings.volume);
    if (ncn.player) ncn.player.then((p) => p.setVolume(settings.volume / 100));
    osd("🔈 เสียง ".concat(settings.volume, "%"));
  }
  function removeLast() {
    const r = state.queue.pop();
    if (r) {
      saveQueue();
      osd("🗑 ลบออกจากคิว: " + r.title);
      renderQueue();
      updateNextbar();
    } else osd("คิวว่าง");
  }
  function clearQueue() {
    if (!state.queue.length) return osd("คิวว่าง");
    state.queue = [];
    saveQueue();
    renderQueue();
    updateNextbar();
    osd("🗑 ล้างคิวทั้งหมดแล้ว");
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", togglePause);
    navigator.mediaSession.setActionHandler("pause", togglePause);
    navigator.mediaSession.setActionHandler("nexttrack", skip);
  }
  function renderQueue() {
    broadcast();
    els.qcount.textContent = state.queue.length;
    els.queue.innerHTML = state.queue.length ? state.queue.map((i, n) => "<li>".concat(esc(i.title), ' <button class="rm" data-i="').concat(n, '" title="ลบออกจากคิว">✕</button></li>')).join("") : '<div class="empty">ยังไม่มีเพลงในคิว</div>';
  }
  const CACHE_KEY = "karaoke.web.searchcache";
  const searchCache = store.get(CACHE_KEY, {});
  let searchTimer = null, autoHideTimer = null;
  function openSearch(initial) {
    els.search.hidden = false;
    els.help.hidden = true;
    els.q.value = initial || "";
    els.q.focus();
    renderSuffix();
    renderQueue();
    if (initial) onInput();
    else {
      state.yt = [];
      searchLocal("");
    }
    resetAutoHide();
  }
  function closeSearch() {
    els.search.hidden = true;
    els.q.blur();
    els.tbKeyboard && els.tbKeyboard.classList.remove("on");
    clearTimeout(searchTimer);
    searchTimer = null;
    clearTimeout(autoHideTimer);
    focusCatcher();
  }
  function resetAutoHide() {
    clearTimeout(autoHideTimer);
    autoHideTimer = setTimeout(() => {
      if (state.current && isPlaying()) closeSearch();
    }, 2e4);
  }
  function renderSuffix() {
    els.suffixOpt.textContent = settings.suffix ? '✅ เติมคำว่า "karaoke" ต่อท้ายคำค้นอัตโนมัติ (F2 หรือแตะที่นี่เพื่อปิด)' : '⬜ ค้นตามที่พิมพ์ตรง ๆ (F2 หรือแตะที่นี่เพื่อเปิดการเติม "karaoke")';
  }
  function onInput() {
    resetAutoHide();
    clearTimeout(searchTimer);
    const q = els.q.value.trim();
    state.yt = [];
    searchLocal(q);
    if (q.length >= 2) searchTimer = setTimeout(() => searchYT(q), searchUrl() ? 700 : 1200);
  }
  function searchLocal(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const nick = ncn.lib && q ? ncn.lib.search(q, 40).map((s) => ({ id: "ncn:" + s.id, src: "ncn", title: s.t, channel: s.a, key: s.k })) : [];
    const nickIds = new Set(nick.map((s) => s.id));
    state.local = nick.concat(state.history.filter((s) => !nickIds.has(s.id)).filter((s) => words.every((w) => "".concat(s.title, " ").concat(s.channel).toLowerCase().includes(w))).slice(0, 15).map((s) => __spreadProps(__spreadValues({}, s), { cached: true })));
    mergeResults();
  }
  const isoDur = (s) => {
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || "");
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  };
  async function searchYT(rawQ) {
    searchTimer = null;
    state.lastSearched = rawQ;
    if (!searchUrl() && !apiKey()) {
      openSettings();
      return;
    }
    let q = rawQ;
    if (settings.suffix && !/karaoke|คาราโอเกะ/i.test(q)) q += " karaoke";
    const seq = ++state.searchSeq;
    const hit = searchCache[q];
    if (hit && Date.now() - hit.t < 24 * 36e5) {
      state.yt = hit.rows;
      mergeResults();
      return;
    }
    els.searching.hidden = false;
    try {
      let rows = null, proxyErr = "";
      if (searchUrl()) {
        try {
          const r = await fetch(searchUrl() + "/?q=" + encodeURIComponent(q)).then((r2) => r2.json());
          if (r.error) throw new Error(r.error);
          rows = r.results || [];
        } catch (e) {
          proxyErr = e.message || "ติดต่อตัวกลางค้นหาไม่ได้";
          console.warn("worker search failed:", e);
        }
      }
      if (rows === null) {
        if (!apiKey()) throw new Error("ค้นหาไม่สำเร็จ: " + proxyErr);
        rows = await searchApi(q);
      }
      searchCache[q] = { t: Date.now(), rows };
      const keys = Object.keys(searchCache);
      if (keys.length > 80) keys.sort((a, b) => searchCache[a].t - searchCache[b].t).slice(0, keys.length - 80).forEach((k) => delete searchCache[k]);
      store.set(CACHE_KEY, searchCache);
      if (seq !== state.searchSeq) return;
      state.yt = rows;
      mergeResults();
    } catch (e) {
      if (seq === state.searchSeq) osd("⚠ " + e.message, 4500);
    } finally {
      if (seq === state.searchSeq) els.searching.hidden = true;
    }
  }
  async function searchApi(q) {
    {
      const p = new URLSearchParams({
        part: "snippet",
        type: "video",
        videoEmbeddable: "true",
        maxResults: "20",
        q,
        key: apiKey()
      });
      const r = await fetch("https://www.googleapis.com/youtube/v3/search?" + p).then((r2) => r2.json());
      if (r.error) throw new Error(apiError(r.error));
      let rows = (r.items || []).filter((i) => i.id && i.id.videoId).map((i) => ({
        id: i.id.videoId,
        title: decode(i.snippet.title),
        channel: decode(i.snippet.channelTitle),
        thumb: (i.snippet.thumbnails.medium || i.snippet.thumbnails.default || {}).url || "",
        duration: 0
      }));
      if (rows.length) {
        const d = await fetch("https://www.googleapis.com/youtube/v3/videos?" + new URLSearchParams({
          part: "contentDetails",
          id: rows.map((x) => x.id).join(","),
          key: apiKey()
        })).then((r2) => r2.json()).catch(() => ({}));
        const dur = {};
        (d.items || []).forEach((v) => {
          dur[v.id] = isoDur(v.contentDetails.duration);
        });
        rows = rows.map((x) => __spreadProps(__spreadValues({}, x), { duration: dur[x.id] || 0 }));
      }
      return rows;
    }
  }
  function apiError(err) {
    const reason = err.errors && err.errors[0] && err.errors[0].reason;
    if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") return "โควตาค้นหาวันนี้หมดแล้ว (รีเซ็ตเวลา 14:00 น. เวลาไทย) — ยังเล่นเพลงจากประวัติได้";
    if (reason === "keyInvalid" || err.code === 400) return "API key ไม่ถูกต้อง — กด F3 เพื่อแก้ไข";
    if (err.code === 403) return "API key ใช้กับเว็บนี้ไม่ได้ (ตรวจการจำกัดโดเมน/เปิดใช้ YouTube Data API v3)";
    return "ค้นหาไม่สำเร็จ: " + (err.message || err.code);
  }
  function mergeResults() {
    var _a;
    const seen = new Set(state.local.map((r) => r.id));
    const prevId = (_a = state.results[state.sel]) == null ? void 0 : _a.id;
    state.results = [...state.local, ...state.yt.filter((r) => !seen.has(r.id))];
    const keep = state.results.findIndex((r) => r.id === prevId);
    state.sel = keep >= 0 && els.q.value.trim() ? keep : 0;
    renderResults();
  }
  function renderResults() {
    var _a;
    if (!state.results.length) {
      const q = els.q.value.trim();
      els.results.innerHTML = '<div class="empty">'.concat(!q ? state.history.length ? "" : "พิมพ์ชื่อเพลงหรือศิลปิน" : searchTimer || !els.searching.hidden ? "กำลังค้นหา… (กด Enter เพื่อค้นทันที)" : "ไม่พบเพลง", "</div>");
      return;
    }
    els.results.innerHTML = state.results.map((r, i) => '\n      <li class="'.concat(i === state.sel ? "sel" : "", '">\n        ').concat(isNcn(r) ? '<div class="ncnthumb">🎹<small>'.concat(esc(r.key || ""), "</small></div>") : '<img src="'.concat(esc(r.thumb), '" alt="" loading="lazy">'), '\n        <div>\n          <div class="t">').concat(esc(r.title), '</div>\n          <div class="m">').concat(isNcn(r) ? '<span class="badge nick">Nick</span>' : "").concat(r.cached ? '<span class="badge">เคยร้อง</span>' : "").concat(esc(fmtTime(r.duration)), " ").concat(r.channel ? "· " + esc(r.channel) : "").concat(isNcn(r) ? " · #" + esc(r.id.slice(4)) : "", "</div>\n        </div>\n        ").concat(isTouch ? '<button class="tbtn playnow">▶ เล่นเลย</button>' : "", "\n      </li>")).join("");
    (_a = els.results.children[state.sel]) == null ? void 0 : _a.scrollIntoView({ block: "nearest" });
  }
  function moveSel(d) {
    if (!state.results.length) return;
    state.sel = (state.sel + d + state.results.length) % state.results.length;
    renderResults();
  }
  function onEnter(now) {
    const q = els.q.value.trim();
    if (q && q !== state.lastSearched) {
      clearTimeout(searchTimer);
      searchYT(q);
      if (isTouch) els.q.blur();
      return;
    }
    if (!state.results.length) return;
    enqueue(state.results[state.sel], now);
    closeSearch();
  }
  els.q.addEventListener("input", onInput);
  function openSettings() {
    els.settings.hidden = false;
    els.search.hidden = true;
    els.help.hidden = true;
    els.apiKey.value = settings.apiKey;
    els.apiKey.focus();
  }
  function closeSettings() {
    els.settings.hidden = true;
    focusCatcher();
  }
  const focusCatcher = () => {
    if (isTouch) return;
    if (els.search.hidden && els.settings.hidden) els.catcher.focus({ preventScroll: true });
  };
  els.catcher.addEventListener("input", () => {
    const v = els.catcher.value;
    els.catcher.value = "";
    if (v.trim() && els.search.hidden) openSearch(v);
  });
  els.catcher.addEventListener("blur", () => setTimeout(focusCatcher, 0));
  window.addEventListener("focus", focusCatcher);
  window.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement && document.activeElement.tagName === "IFRAME") {
      document.activeElement.blur();
      focusCatcher();
    }
  }, 0));
  document.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (castKeys(e)) return;
    if (fsFromGesture(e)) return;
    if (ncn.player) ncn.player.then((p) => p.resume());
    document.body.classList.remove("mouse");
    const k = e.key;
    if (!els.settings.hidden) {
      if (k === "Escape") {
        e.preventDefault();
        closeSettings();
      } else if (k === "Enter") {
        e.preventDefault();
        settings.apiKey = els.apiKey.value.trim();
        saveSettings();
        closeSettings();
        osd(settings.apiKey ? "✔ บันทึก API key แล้ว" : "ลบ API key แล้ว");
      }
      return;
    }
    if (k === "F1") {
      e.preventDefault();
      els.help.hidden = !els.help.hidden;
      if (!els.help.hidden) closeSearch();
      return;
    }
    if (k === "F3") {
      e.preventDefault();
      openSettings();
      return;
    }
    if (k === "F9") {
      e.preventDefault();
      showRemoteFor(2e4);
      return;
    }
    if (k === "F7") {
      e.preventDefault();
      startCast();
      return;
    }
    if (k === "F6") {
      e.preventDefault();
      if (e.shiftKey) clearMascot();
      else pickMascot();
      return;
    }
    if (k === "F10" || k === "F8") {
      e.preventDefault();
      connectNcn(e.shiftKey);
      return;
    }
    if (ncn.perm && (k === "Enter" || k === " ")) {
      e.preventDefault();
      grantNcnPermission();
      return;
    }
    if (isNcn(state.current) && e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) {
      e.preventDefault();
      ncnKey(k === "ArrowUp" ? 1 : -1);
      return;
    }
    if (isNcn(state.current) && k === "Tab") {
      e.preventDefault();
      ncnMelody();
      return;
    }
    if (k === "F11") return;
    if (!els.help.hidden && k === "Escape") {
      els.help.hidden = true;
      return;
    }
    if (!els.search.hidden) {
      resetAutoHide();
      switch (k) {
        case "Escape":
          e.preventDefault();
          closeSearch();
          return;
        case "ArrowDown":
          e.preventDefault();
          moveSel(1);
          return;
        case "ArrowUp":
          e.preventDefault();
          moveSel(-1);
          return;
        case "PageDown":
          e.preventDefault();
          moveSel(5);
          return;
        case "PageUp":
          e.preventDefault();
          moveSel(-5);
          return;
        case "Enter":
          e.preventDefault();
          onEnter(e.ctrlKey || e.metaKey || e.shiftKey);
          return;
        case "Tab":
          e.preventDefault();
          return;
        case "F2":
          e.preventDefault();
          settings.suffix = !settings.suffix;
          saveSettings();
          renderSuffix();
          if (els.q.value.trim()) searchYT(els.q.value.trim());
          return;
        case "F4":
          e.preventDefault();
          clearQueue();
          return;
      }
      if (e.ctrlKey && k === "ArrowRight") {
        e.preventDefault();
        skip();
        return;
      }
      if (document.activeElement !== els.q) els.q.focus();
      return;
    }
    if (e.ctrlKey && k === "ArrowRight") {
      e.preventDefault();
      skip();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (k) {
      case " ":
        e.preventDefault();
        togglePause();
        return;
      case "Tab":
        e.preventDefault();
        osd("เวอร์ชันเว็บแยกช่องเสียงไม่ได้ — ใช้เวอร์ชันรันในเครื่องถ้าต้องการตัดเสียงร้อง", 2600);
        return;
      case "End":
        e.preventDefault();
        skip();
        return;
      case "Home":
        e.preventDefault();
        if (isNcn(state.current)) {
          if (ncn.player) ncn.player.then((p) => {
            p.restart();
            osd("⏮ เริ่มเพลงใหม่");
          });
        } else if (state.current && playerReady) {
          player.seekTo(0, true);
          osd("⏮ เริ่มเพลงใหม่");
        }
        return;
      case "ArrowLeft":
        e.preventDefault();
        seek(-5);
        return;
      case "ArrowRight":
        e.preventDefault();
        seek(5);
        return;
      case "ArrowUp":
      case "+":
      case "=":
        e.preventDefault();
        changeVolume(10);
        return;
      case "ArrowDown":
      case "-":
        e.preventDefault();
        changeVolume(-10);
        return;
      case "Enter":
        e.preventDefault();
        openSearch("");
        return;
      case "Delete":
        e.preventDefault();
        removeLast();
        return;
      case "F4":
        e.preventDefault();
        clearQueue();
        return;
      case "Escape":
        return;
    }
    if (k.length === 1) {
      e.preventDefault();
      openSearch(k);
    }
  });
  document.addEventListener("mousemove", () => document.body.classList.add("mouse"));
  els.results.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    state.sel = [...els.results.children].indexOf(li);
    enqueue(state.results[state.sel], !!e.target.closest(".playnow"));
    closeSearch();
  });
  els.queue.addEventListener("click", (e) => {
    const b = e.target.closest(".rm");
    if (!b) return;
    const [r] = state.queue.splice(+b.dataset.i, 1);
    if (r) {
      saveQueue();
      renderQueue();
      updateNextbar();
      osd("🗑 ลบออกจากคิว: " + r.title);
    }
  });
  const MASCOT_KEY = "karaoke.web.mascot";
  const mascotInput = document.createElement("input");
  mascotInput.type = "file";
  mascotInput.accept = "image/*";
  mascotInput.style.display = "none";
  document.body.appendChild(mascotInput);
  function mascotSvg(n) {
    const id = (s) => s + n;
    return '<svg class="mc" viewBox="0 0 140 172" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">\n  <defs>\n    <radialGradient id="'.concat(id("mcH"), '" cx="38%" cy="32%" r="72%"><stop offset="0" stop-color="#c9fdff"/><stop offset=".5" stop-color="#43d3ea"/><stop offset="1" stop-color="#1773ad"/></radialGradient>\n    <linearGradient id="').concat(id("mcB"), '" x1="0" x2="1"><stop offset="0" stop-color="#ff6fc0"/><stop offset=".55" stop-color="#d8409f"/><stop offset="1" stop-color="#7d2a8c"/></linearGradient>\n    <pattern id="').concat(id("mcM"), '" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 3.5h7M3.5 0v7" stroke="#fff" stroke-opacity=".28" stroke-width="1"/></pattern>\n    <clipPath id="').concat(id("mcC"), '"><circle cx="70" cy="52" r="38"/></clipPath>\n  </defs>\n  <g class="mc-notes" font-family="Arial, sans-serif" font-weight="bold">\n    <text class="mc-n1" x="6" y="58" font-size="26" fill="#ffe14d">♪</text>\n    <text class="mc-n2" x="114" y="44" font-size="24" fill="#7dffb0">♫</text>\n  </g>\n  <g class="mc-legs" fill="#5a2a88">\n    <rect x="55" y="140" width="8" height="16" rx="4"/><rect x="77" y="140" width="8" height="16" rx="4"/>\n    <ellipse cx="56" cy="158" rx="11" ry="5.5" fill="#ffd23f"/><ellipse cx="84" cy="158" rx="11" ry="5.5" fill="#ffd23f"/>\n  </g>\n  <path d="M48 88 L92 88 L83 142 Q70 150 57 142 Z" fill="url(#').concat(id("mcB"), ')"/>\n  <path d="M60 100 L62 134" stroke="#fff" stroke-opacity=".35" stroke-width="4" stroke-linecap="round"/>\n  <g class="mc-armL"><path d="M52 104 Q34 102 24 86" stroke="#5a2a88" stroke-width="6.5" fill="none" stroke-linecap="round"/><circle cx="23" cy="83" r="7.5" fill="#fff"/></g>\n  <g class="mc-armR"><path d="M88 104 Q106 102 116 86" stroke="#5a2a88" stroke-width="6.5" fill="none" stroke-linecap="round"/><circle cx="117" cy="83" r="7.5" fill="#fff"/></g>\n  <rect x="44" y="82" width="52" height="13" rx="6.5" fill="#ffd23f"/>\n  <rect x="44" y="86" width="52" height="3" fill="#e0a800" opacity=".6"/>\n  <circle cx="70" cy="52" r="38" fill="url(#').concat(id("mcH"), ')"/>\n  <g clip-path="url(#').concat(id("mcC"), ')"><rect x="30" y="12" width="80" height="80" fill="url(#').concat(id("mcM"), ')"/></g>\n  <circle cx="70" cy="52" r="38" fill="none" stroke="#0f5b8c" stroke-width="2.5"/>\n  <ellipse cx="55" cy="32" rx="11" ry="6" fill="#fff" opacity=".6" transform="rotate(-20 55 32)"/>\n  <g class="mc-eyes">\n    <ellipse cx="57" cy="52" rx="5.5" ry="7.5" fill="#1b1033"/><ellipse cx="83" cy="52" rx="5.5" ry="7.5" fill="#1b1033"/>\n    <circle cx="59.5" cy="48.5" r="2.2" fill="#fff"/><circle cx="85.5" cy="48.5" r="2.2" fill="#fff"/>\n  </g>\n  <ellipse cx="47" cy="64" rx="6.5" ry="3.8" fill="#ff7fb5" opacity=".85"/><ellipse cx="93" cy="64" rx="6.5" ry="3.8" fill="#ff7fb5" opacity=".85"/>\n  <path class="mc-mouth" d="M61 63 Q70 77 79 63 Z" fill="#6b1238"/>\n  <path d="M64.5 67.5 Q70 73 75.5 67.5 Q70 70 64.5 67.5 Z" fill="#ff8fab"/>\n</svg>');
  }
  document.querySelectorAll(".mascot-svg").forEach((el, i) => {
    el.innerHTML = mascotSvg(i);
  });
  function applyMascot(url) {
    document.querySelectorAll(".mascot").forEach((w) => {
      const img = w.querySelector(".mascot-img"), svg = w.querySelector(".mascot-svg");
      if (!img || !svg) return;
      if (url) {
        img.src = url;
        img.hidden = false;
        svg.hidden = true;
      } else {
        img.removeAttribute("src");
        img.hidden = true;
        svg.hidden = false;
      }
    });
  }
  function pickMascot() {
    mascotInput.click();
  }
  function clearMascot() {
    try {
      localStorage.removeItem(MASCOT_KEY);
    } catch (e) {
    }
    applyMascot(null);
    osd("🎤 กลับมาใช้น้องไมค์แล้ว", 1500);
  }
  function loadMascot(file) {
    return new Promise((res, rej) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => {
        const sc = Math.min(1, 256 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        const g = cv.getContext("2d");
        g.imageSmoothingEnabled = sc < 1;
        g.drawImage(img, 0, 0, w, h);
        try {
          const d = g.getImageData(0, 0, w, h), px = d.data;
          const r0 = px[0], g0 = px[1], b0 = px[2], a0 = px[3];
          if (a0 > 200) {
            for (let i = 0; i < px.length; i += 4) {
              const dr = px[i] - r0, dg = px[i + 1] - g0, db = px[i + 2] - b0;
              if (dr * dr + dg * dg + db * db < 40 * 40) px[i + 3] = 0;
            }
            g.putImageData(d, 0, 0);
          }
        } catch (e) {
        }
        URL.revokeObjectURL(u);
        res(cv.toDataURL("image/png"));
      };
      img.onerror = () => {
        URL.revokeObjectURL(u);
        rej(new Error("เปิดรูปนี้ไม่ได้"));
      };
      img.src = u;
    });
  }
  mascotInput.addEventListener("change", async () => {
    const f = mascotInput.files && mascotInput.files[0];
    mascotInput.value = "";
    if (!f) return;
    try {
      const url = await loadMascot(f);
      try {
        localStorage.setItem(MASCOT_KEY, url);
      } catch (e) {
      }
      applyMascot(url);
      osd("✔ ตั้งรูปตัวการ์ตูนแล้ว (Shift+F6 กลับเป็นน้องไมค์)", 2500);
    } catch (e) {
      osd("⚠ " + e.message, 3e3);
    }
  });
  let mascotNow = null;
  try {
    mascotNow = localStorage.getItem(MASCOT_KEY);
  } catch (e) {
  }
  applyMascot(mascotNow);
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsOK = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  let fsArmed = false;
  function remoteFullscreen() {
    if (fsEl()) {
      toggleFullscreen();
      return;
    }
    const d = document.documentElement, req = d.requestFullscreen || d.webkitRequestFullscreen;
    if (!req) {
      osd("เบราว์เซอร์นี้ขยายเต็มจอเองไม่ได้ — ใช้ปุ่มเต็มจอของเบราว์เซอร์/ทีวีแทน", 3500);
      return;
    }
    const arm = () => {
      if (fsEl()) return;
      fsArmed = true;
      osd("📺 กดปุ่ม OK บนรีโมตทีวี (หรือปุ่มใดก็ได้ / แตะจอ) หนึ่งครั้ง เพื่อขยายเต็มจอ", 12e3);
      setTimeout(() => {
        fsArmed = false;
      }, 12e3);
    };
    try {
      const r = req.call(d);
      if (r && r.catch) r.catch(arm);
      else setTimeout(arm, 400);
    } catch (e) {
      arm();
    }
  }
  function fsFromGesture(e) {
    if (!fsArmed) return false;
    fsArmed = false;
    if (e) e.preventDefault();
    els.osd.classList.remove("show");
    toggleFullscreen();
    return true;
  }
  document.addEventListener("pointerdown", (e) => {
    fsFromGesture(e);
  }, true);
  function toggleFullscreen() {
    const d = document.documentElement;
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      const r = (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
      if (r && r.catch) r.catch(() => {
      });
    }
  }
  els.toolbar.addEventListener("pointerdown", (e) => e.preventDefault());
  $("#closeSearch").addEventListener("pointerdown", (e) => e.preventDefault());
  els.tbKeyboard.addEventListener("click", () => {
    if (els.search.hidden) openSearch("");
    else if (document.activeElement === els.q) els.q.blur();
    else els.q.focus();
    syncKeyboardBtn();
  });
  els.suffixOpt.addEventListener("click", () => {
    settings.suffix = !settings.suffix;
    saveSettings();
    renderSuffix();
    state.lastSearched = "";
    if (els.q.value.trim()) searchYT(els.q.value.trim());
  });
  $("#tbPlay").addEventListener("click", togglePause);
  $("#tbNext").addEventListener("click", skip);
  $("#tbKeyDown").addEventListener("click", () => ncnKey(-1));
  $("#tbKeyUp").addEventListener("click", () => ncnKey(1));
  $("#tbMelody").addEventListener("click", ncnMelody);
  if (ncnOpt) ncnOpt.addEventListener("click", () => connectNcn(false));
  const ncnIdleBtn = $("#ncnIdleBtn");
  if (ncnIdleBtn) {
    ncnIdleBtn.hidden = !NCN_OK || CAST_RX;
    ncnIdleBtn.addEventListener("click", () => connectNcn(false));
  }
  $("#tbRemote").addEventListener("click", () => showRemoteFor(2e4));
  const tbFull = $("#tbFull");
  if (tbFull) {
    tbFull.hidden = !fsOK;
    tbFull.addEventListener("click", toggleFullscreen);
    const sync = () => {
      tbFull.textContent = fsEl() ? "🗗" : "⛶";
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
  }
  $("#closeSearch").addEventListener("click", closeSearch);
  els.search.addEventListener("click", (e) => {
    if (e.target === els.search) closeSearch();
  });
  $("#saveKey").addEventListener("click", () => {
    settings.apiKey = els.apiKey.value.trim();
    saveSettings();
    closeSettings();
    osd(settings.apiKey ? "✔ บันทึก API key แล้ว" : "ลบ API key แล้ว");
  });
  $("#closeKey").addEventListener("click", closeSettings);
  $("#mascotPick").addEventListener("click", pickMascot);
  $("#mascotClear").addEventListener("click", clearMascot);
  function syncKeyboardBtn() {
    setTimeout(() => els.tbKeyboard.classList.toggle("on", document.activeElement === els.q), 50);
  }
  els.q.addEventListener("focus", syncKeyboardBtn);
  els.q.addEventListener("blur", syncKeyboardBtn);
  let dimTimer;
  const wake = () => {
    els.toolbar.classList.remove("dim");
    clearTimeout(dimTimer);
    dimTimer = setTimeout(() => els.toolbar.classList.add("dim"), 4e3);
  };
  document.addEventListener("touchstart", () => {
    if (!document.body.classList.contains("touch")) document.body.classList.add("touch");
    wake();
  }, { passive: true });
  wake();
  const PEER_PREFIX = "osk-karaoke-";
  const remote = { peer: null, conns: /* @__PURE__ */ new Set(), code: CAST_RX ? (QS.get("room") || "").replace(/\D/g, "") || null : store.get("karaoke.web.room", null), disabled: false, tries: 0, online: false, showUntil: 0, relay: null, relayOn: false, relayN: 0, relayStarted: false };
  const remoteBox = $("#remoteBox");
  function remoteUrl() {
    const base = location.href.replace(/[#?].*$/, "").replace(/index\.html$/, "");
    return base.replace(/\/?$/, "/") + "remote.html?room=" + remote.code;
  }
  function drawQr() {
    $("#roomCode").textContent = remote.code || "—";
    if (!remote.code || !window.qrcode) return;
    try {
      const qr = qrcode(0, "M");
      qr.addData(remoteUrl());
      qr.make();
      $("#qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) {
      console.warn(e);
    }
  }
  function remoteStatus() {
    const n = remote.conns.size + remote.relayN;
    $("#remoteStatus").textContent = !(remote.online || remote.relayOn) ? "⏳ กำลังเชื่อมต่อระบบรีโมต…" : n ? "✅ มีมือถือเชื่อมต่ออยู่ ".concat(n, " เครื่อง") : "พร้อมให้มือถือเชื่อมต่อ";
  }
  function showRemoteFor(ms) {
    remote.showUntil = Date.now() + ms;
    updateRemoteBox();
  }
  function updateRemoteBox() {
    const show = !remote.disabled && (!!window.Peer || !!searchUrl()) && !!remote.code && (!els.idle.hidden || !els.search.hidden || Date.now() < remote.showUntil);
    remoteBox.hidden = !show;
  }
  setInterval(updateRemoteBox, 1e3);
  function relaySend(m) {
    const ws = remote.relay;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(m));
      } catch (e) {
      }
    }
  }
  function startRelay() {
    if (remote.relayStarted || !searchUrl() || !window.WebSocket) return;
    remote.relayStarted = true;
    let ping = 0;
    const open = () => {
      const ws = new WebSocket(searchUrl().replace(/^http/, "ws") + "/room/" + remote.code + "?role=tv");
      remote.relay = ws;
      ws.onopen = () => {
        remote.relayOn = true;
        remoteStatus();
        relaySend(stateMsg());
        clearInterval(ping);
        ping = setInterval(() => {
          try {
            ws.send("ping");
          } catch (e) {
          }
        }, 25e3);
      };
      ws.onmessage = (e) => {
        if (e.data === "pong") return;
        let d;
        try {
          d = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        if (d.t === "peers") {
          if (d.n > remote.relayN) osd("📱 มือถือเชื่อมต่อแล้ว");
          remote.relayN = d.n;
          remoteStatus();
          return;
        }
        const from = d.from;
        handleRemote(d, { send: (x) => relaySend(Object.assign({ to: from }, x)) });
      };
      ws.onclose = () => {
        clearInterval(ping);
        if (remote.disabled) return;
        if (remote.relay === ws) {
          remote.relayOn = false;
          remote.relayN = 0;
          remoteStatus();
        }
        setTimeout(open, 3e3);
      };
    };
    open();
  }
  function startRemote() {
    if (!remote.code) {
      remote.code = String(1e4 + Math.floor(Math.random() * 9e4));
      store.set("karaoke.web.room", remote.code);
    }
    drawQr();
    remoteStatus();
    updateRemoteBox();
    startRelay();
    if (!window.Peer) {
      console.warn("PeerJS not loaded");
      return;
    }
    const peer = new Peer(PEER_PREFIX + remote.code);
    remote.peer = peer;
    peer.on("open", () => {
      remote.online = true;
      remote.tries = 0;
      remoteStatus();
    });
    peer.on("disconnected", () => {
      remote.online = false;
      remoteStatus();
      setTimeout(() => {
        if (!peer.destroyed && !remote.disabled) peer.reconnect();
      }, 2e3);
    });
    peer.on("error", (err) => {
      if (err.type === "unavailable-id") {
        peer.destroy();
        if (++remote.tries > 4) {
          remote.code = null;
          store.set("karaoke.web.room", null);
          remote.tries = 0;
          if (remote.relay) remote.relay.close();
        }
        if (!remote.disabled) setTimeout(startRemote, 3e3);
      } else if (["network", "server-error", "socket-error", "socket-closed"].includes(err.type)) {
        remote.online = false;
        remoteStatus();
        setTimeout(() => {
          if (!peer.destroyed && peer.disconnected) peer.reconnect();
        }, 4e3);
      }
    });
    peer.on("connection", (conn) => {
      conn.on("open", () => {
        remote.conns.add(conn);
        remoteStatus();
        conn.send(stateMsg());
        osd("📱 มือถือเชื่อมต่อแล้ว");
      });
      conn.on("data", (d) => handleRemote(d, conn));
      const gone = () => {
        remote.conns.delete(conn);
        remoteStatus();
      };
      conn.on("close", gone);
      conn.on("error", gone);
    });
  }
  function stateMsg() {
    const pick = (i) => i && { id: i.id, title: i.title, channel: i.channel || "", duration: i.duration || 0, src: i.src || "yt", key: i.key || "" };
    let paused = false;
    try {
      paused = isNcn(state.current) ? !els.paused.hidden : playerReady && player.getPlayerState() !== YT.PlayerState.PLAYING;
    } catch (e) {
    }
    return { t: "state", current: pick(state.current), queue: state.queue.map(pick), paused, nick: CAST_RX ? cast.nick : ncn.lib ? ncn.lib.index.length : 0, ncnStatus: isNcn(state.current) ? $("#ncnStatus").textContent : "" };
  }
  function broadcast() {
    if (!remote.conns) return;
    if (remote.relayOn) relaySend(stateMsg());
    if (!remote.conns.size) return;
    const m = stateMsg();
    for (const c of remote.conns) {
      try {
        c.send(m);
      } catch (e) {
      }
    }
  }
  function handleRemote(d, conn) {
    if (!d || typeof d !== "object") return;
    if (d.t === "ncnSearch" && CAST_RX) {
      castAsk({ t: "ncnSearch", q: String(d.q || "").slice(0, 100) }).then((r) => {
        try {
          conn && conn.send({ t: "ncnResults", rid: d.rid, results: r.results || [] });
        } catch (e) {
        }
      }).catch(() => {
        try {
          conn && conn.send({ t: "ncnResults", rid: d.rid, results: [] });
        } catch (e) {
        }
      });
      return;
    }
    if (d.t === "add" && d.song && /^ncn:/.test(d.song.id) && CAST_RX) {
      const g = d.song;
      enqueue({ id: String(g.id).slice(0, 160), src: "ncn", title: String(g.title || "").slice(0, 200), channel: String(g.channel || "").slice(0, 100), key: String(g.key || "").slice(0, 8), fromRemote: true }, !!d.now);
      return;
    }
    if (d.t === "ncnSearch") {
      const res = ncn.lib ? ncn.lib.search(String(d.q || "").slice(0, 100), 30).map((s) => ({ id: "ncn:" + s.id, src: "ncn", title: s.t, channel: s.a, key: s.k })) : [];
      try {
        conn && conn.send({ t: "ncnResults", rid: d.rid, results: res });
      } catch (e) {
      }
      return;
    }
    if (d.t === "add" && d.song && /^ncn:/.test(d.song.id)) {
      const s = ncn.lib && ncn.lib.get(String(d.song.id).slice(4));
      if (s) enqueue({ id: "ncn:" + s.id, src: "ncn", title: s.t, channel: s.a, key: s.k, fromRemote: true }, !!d.now);
      return;
    }
    if (d.t === "key") {
      ncnKey(d.d > 0 ? 1 : -1);
      return;
    }
    if (d.t === "fullscreen") {
      remoteFullscreen();
      return;
    }
    if (d.t === "melody") {
      ncnMelody();
      return;
    }
    if (d.t === "add" && d.song && /^[\w-]{11}$/.test(d.song.id)) {
      const song = {
        id: d.song.id,
        title: String(d.song.title || d.song.id).slice(0, 200),
        channel: String(d.song.channel || "").slice(0, 100),
        duration: +d.song.duration || 0,
        thumb: "https://i.ytimg.com/vi/".concat(d.song.id, "/mqdefault.jpg")
      };
      enqueue(song, !!d.now);
    } else if (d.t === "remove") {
      const i = state.queue.findIndex((q) => q.id === d.id);
      if (i >= 0) {
        const [r] = state.queue.splice(i, 1);
        saveQueue();
        renderQueue();
        updateNextbar();
        osd("🗑 ลบออกจากคิว: " + r.title);
      }
    } else if (d.t === "pause") togglePause();
    else if (d.t === "next") skip();
    else if (d.t === "sync") broadcast();
  }
  const cast = { conn: null, ctrl: null, pend: /* @__PURE__ */ new Map(), seq: 0, nick: 0, handed: false };
  function bufToB64(buf) {
    const u = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s);
  }
  function b64ToBuf(b64) {
    const s = atob(b64 || ""), u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u.buffer;
  }
  function castSend(c, m) {
    try {
      if (c && c.state === "connected") c.send(JSON.stringify(m));
    } catch (e) {
    }
  }
  function castAsk(m) {
    return new Promise((res, rej) => {
      if (!cast.conn) return rej(new Error("ยังไม่ได้เชื่อมกับคอม"));
      const id = ++cast.seq;
      cast.pend.set(id, { res, rej });
      castSend(cast.conn, Object.assign({ rid: id }, m));
      setTimeout(() => {
        if (cast.pend.has(id)) {
          cast.pend.delete(id);
          rej(new Error("คอมไม่ตอบ (กด Enter ที่คอมถ้ามีข้อความขออนุญาต)"));
        }
      }, 3e4);
    });
  }
  if (CAST_RX) {
    document.body.classList.add("castrx");
    const use = (c) => {
      cast.conn = c;
      c.onmessage = (e) => {
        let d;
        try {
          d = JSON.parse(e.data);
        } catch (x) {
          return;
        }
        if (d.re) {
          const p = cast.pend.get(d.re);
          if (p) {
            cast.pend.delete(d.re);
            d.error ? p.rej(new Error(d.error)) : p.res(d);
          }
          return;
        }
        if (d.t === "handoff") {
          cast.nick = d.nick || 0;
          if (d.mascot) applyMascot(d.mascot);
          (d.items || []).forEach((it) => {
            if (it && it.id) state.queue.push(it);
          });
          renderQueue();
          updateNextbar();
          if (!state.current && state.queue.length) playNext();
          return;
        }
        if (d.t === "giveback") {
          castSend(c, { re: d.rid, items: (state.current ? [state.current] : []).concat(state.queue) });
          return;
        }
        handleRemote(d, null);
      };
      castSend(c, { t: "ready" });
    };
    if (navigator.presentation && navigator.presentation.receiver) {
      navigator.presentation.receiver.connectionList.then((list) => {
        list.connections.forEach(use);
        list.onconnectionavailable = (e) => use(e.connection);
      });
    }
  }
  const CAST_OK = !CAST_RX && "PresentationRequest" in window && window.isSecureContext;
  function startCast() {
    if (!CAST_OK) return osd("เบราว์เซอร์นี้แคสต์จากปุ่มไม่ได้ — ใช้ Chrome บนคอม หรือเมนู ⋮ → แคสต์", 4e3);
    if (!remote.code) return osd("รอสักครู่ ระบบรีโมตยังไม่พร้อม", 2e3);
    const url = location.href.replace(/[?#].*$/, "") + "?cast=1&room=" + remote.code;
    let req;
    try {
      req = new PresentationRequest([url]);
    } catch (e) {
      return osd("แคสต์ไม่ได้: " + e.message, 4e3);
    }
    req.start().then(beginCastControl).catch((e) => {
      if (e.name === "NotFoundError") osd("ไม่พบ Chromecast — ต้องอยู่ Wi-Fi เดียวกับคอม", 4e3);
      else if (e.name !== "AbortError" && e.name !== "NotAllowedError") osd("แคสต์ไม่สำเร็จ: " + e.message, 4e3);
    });
  }
  function beginCastControl(c) {
    cast.ctrl = c;
    cast.handed = false;
    osd("📺 กำลังเปิดบนทีวี…", 8e3);
    c.onmessage = (e) => onCtrlMsg(e, c);
    c.onterminate = () => endCast(false);
    c.onclose = () => {
      if (c.state === "terminated") endCast(false);
    };
  }
  function handoff(c) {
    if (cast.handed) return;
    cast.handed = true;
    const items = (state.current ? [state.current] : []).concat(state.queue);
    state.current = null;
    state.queue = [];
    saveQueue();
    if (playerReady) {
      try {
        player.stopVideo();
      } catch (e) {
      }
    }
    stopNcn();
    els.paused.hidden = true;
    remote.disabled = true;
    try {
      if (remote.relay) remote.relay.close();
    } catch (e) {
    }
    try {
      if (remote.peer) remote.peer.destroy();
    } catch (e) {
    }
    remote.conns.clear();
    updateRemoteBox();
    let mascot = null;
    try {
      mascot = localStorage.getItem(MASCOT_KEY);
    } catch (e) {
    }
    castSend(c, { t: "handoff", items, nick: ncn.lib ? ncn.lib.index.length : 0, mascot });
    showCastPanel();
  }
  async function onCtrlMsg(e, c) {
    let d;
    try {
      d = JSON.parse(e.data);
    } catch (x) {
      return;
    }
    if (d.t === "ready") {
      handoff(c);
      return;
    }
    if (d.re) {
      const p = cast.pend.get(d.re);
      if (p) {
        cast.pend.delete(d.re);
        p.res(d);
      }
      return;
    }
    if (d.t === "ncnSearch") {
      const results = ncn.lib ? ncn.lib.search(d.q || "", 30).map((x) => ({ id: "ncn:" + x.id, src: "ncn", title: x.t, channel: x.a, key: x.k })) : [];
      castSend(c, { re: d.rid, results });
    } else if (d.t === "ncnRead") {
      try {
        const lib = await ncnLib();
        if (!lib || !lib.root) throw new Error("คอมยังไม่ได้เชื่อมคลังเพลง Nick");
        if (!await lib.ensurePermission(false)) {
          await askNcnPermission();
        }
        const f = await lib.read(String(d.id).slice(4));
        castSend(c, { re: d.rid, mid: bufToB64(f.mid), lyr: bufToB64(f.lyr), cur: bufToB64(f.cur) });
      } catch (err) {
        castSend(c, { re: d.rid, error: err.message });
      }
    }
  }
  function showCastPanel() {
    const box = $("#castPanel"), fr = $("#castFrame");
    fr.onload = () => {
      try {
        fr.contentWindow.focus();
      } catch (e) {
      }
    };
    fr.src = "remote.html?room=" + remote.code + "&embed=1";
    box.hidden = false;
  }
  function castKeys(e) {
    if (!cast.ctrl || $("#castPanel").hidden) return false;
    if (ncn.perm && (e.key === "Enter" || e.key === " ")) return false;
    const k = e.key, c = cast.ctrl;
    if ((e.ctrlKey || e.metaKey) && k === "Enter") {
      e.preventDefault();
      try {
        $("#castFrame").contentWindow.remoteKey("Enter", { ctrl: true });
      } catch (err) {
      }
      return true;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) {
      e.preventDefault();
      castSend(c, { t: "key", d: k === "ArrowUp" ? 1 : -1 });
      return true;
    }
    if (k === " ") {
      e.preventDefault();
      castSend(c, { t: "pause" });
      return true;
    }
    if (k === "End") {
      e.preventDefault();
      castSend(c, { t: "next" });
      osd("⏭ เพลงถัดไป", 900);
      return true;
    }
    if (k === "Tab") {
      e.preventDefault();
      castSend(c, { t: "melody" });
      return true;
    }
    if (k.length === 1 || k === "Enter" || k === "ArrowDown" || k === "ArrowUp" || k === "Backspace" || k === "Escape") {
      e.preventDefault();
      const w = $("#castFrame").contentWindow;
      try {
        if (k.length === 1 && w.typeChar) w.typeChar(k);
        else if (w.remoteKey) w.remoteKey(k, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      } catch (err) {
      }
      return true;
    }
    return true;
  }
  async function endCast(stopNow) {
    const c = cast.ctrl;
    if (stopNow && c) {
      try {
        const id = ++cast.seq;
        const got = await new Promise((res) => {
          cast.pend.set(id, { res });
          castSend(c, { t: "giveback", rid: id });
          setTimeout(() => res(null), 2500);
        });
        if (got && got.items) {
          state.queue = got.items;
          saveQueue();
        }
      } catch (e) {
      }
      try {
        c.terminate();
      } catch (e) {
      }
    }
    cast.ctrl = null;
    location.reload();
  }
  $("#castStop").addEventListener("click", () => endCast(true));
  const tbCast = $("#tbCast"), castIdleBtn = $("#castIdleBtn");
  [tbCast, castIdleBtn].forEach((b) => {
    if (b) {
      b.hidden = !CAST_OK;
      b.addEventListener("click", startCast);
    }
  });
  renderQueue();
  updateNextbar();
  focusCatcher();
  startRemote();
  renderNcnOpt();
  ncnLib().then((l) => {
    renderNcnOpt();
    if (l && !els.search.hidden) searchLocal(els.q.value.trim());
  }).catch((e) => console.warn("ncn", e));
  if (!apiKey() && !searchUrl()) setTimeout(openSettings, 300);
  else if (state.queue.length) osd("มีเพลงค้างในคิว ".concat(state.queue.length, " เพลง — กด Space เพื่อเริ่ม"), 4e3);
})();
