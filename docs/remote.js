// สร้างอัตโนมัติจาก src/remote.js (node build.mjs) — แก้ที่ src/ แทน
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s) || document.createElement("div");
  const CFG = window.KARAOKE_CONFIG || {};
  const PEER_PREFIX = "osk-karaoke-";
  const esc = (s) => String(s != null ? s : "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmtTime = (s) => s ? "".concat(Math.floor(s / 60), ":").concat(("0" + Math.floor(s % 60)).slice(-2)) : "";
  const decode = (s) => new DOMParser().parseFromString(String(s != null ? s : ""), "text/html").documentElement.textContent;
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
  let toastTimer;
  function toast(t, ms = 1800) {
    const el = $("#toast");
    el.textContent = t;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), ms);
  }
  const FAV_KEY = "karaoke.web.favs";
  let favs = store.get(FAV_KEY, []);
  const isFav = (id) => favs.some((f) => f.id === id);
  const starBtn = (id, cls) => '<button class="star '.concat(cls || "").concat(isFav(id) ? " on" : "", '" title="เพลงโปรด">').concat(isFav(id) ? "★" : "☆", "</button>");
  function toggleFav(r) {
    if (!r) return;
    const had = isFav(r.id);
    favs = favs.filter((f) => f.id !== r.id);
    if (!had) favs.unshift({ id: r.id, title: r.title, channel: r.channel || "", duration: r.duration || 0, src: r.src === "ncn" ? "ncn" : "", key: r.key || "" });
    store.set(FAV_KEY, favs);
    toast(had ? "เอาออกจากเพลงโปรดแล้ว" : "⭐ เพิ่มเป็นเพลงโปรดแล้ว");
    $("#favCount").textContent = favs.length;
  }
  function status(t, cls) {
    const el = $("#status");
    el.textContent = t;
    el.className = cls || "";
  }
  let room = (new URLSearchParams(location.search).get("room") || "").replace(/\D/g, "");
  if (!room) {
    $("#join").hidden = false;
    const go = () => {
      const v = $("#roomInput").value.replace(/\D/g, "");
      if (v.length < 4) return toast("ใส่รหัสห้องให้ครบ");
      location.search = "?room=" + v;
    };
    $("#joinBtn").onclick = go;
    $("#roomInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") go();
    });
    return;
  }
  $("#app").hidden = false;
  let peer = null, conn = null, retryTimer = null, last = { current: null, queue: [], paused: false };
  let mode = null, ws = null, tvOn = false, wsPing = 0;
  const RELAY = () => (CFG.searchUrl || "").replace(/\/+$/, "");
  const isOpen = () => mode === "relay" ? !!(ws && ws.readyState === 1 && tvOn) : !!(conn && conn.open);
  const okMsg = () => status("✅ เชื่อมต่อจอเล่นแล้ว · ห้อง " + room, "ok");
  const noTv = () => status("⚠ ไม่พบจอเล่นห้อง " + room + " — เปิดหน้าเว็บที่จอเล่นไว้หรือยัง? (จะต่อให้เองเมื่อจอเล่นเปิด)", "err");
  function connect() {
    clearTimeout(retryTimer);
    if (isOpen()) return;
    if (mode !== "peer" && RELAY() && window.WebSocket) connectRelay();
    else connectPeer();
  }
  function connectRelay() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    status("⏳ กำลังเชื่อมต่อจอเล่น ห้อง " + room + "…");
    let opened = false;
    const sock = new WebSocket(RELAY().replace(/^http/, "ws") + "/room/" + room + "?role=remote");
    ws = sock;
    sock.onopen = () => {
      opened = true;
      mode = "relay";
      clearInterval(wsPing);
      wsPing = setInterval(() => {
        try {
          sock.send("ping");
        } catch (e) {
        }
      }, 25e3);
    };
    sock.onmessage = (e) => {
      if (e.data === "pong") return;
      let d;
      try {
        d = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      if (d.t === "tv") {
        tvOn = !!d.on;
        if (tvOn) {
          okMsg();
          rawSend({ t: "sync" });
        } else noTv();
        return;
      }
      if (d.t === "state" && !tvOn) {
        tvOn = true;
        okMsg();
      }
      onState(d);
    };
    sock.onclose = () => {
      clearInterval(wsPing);
      tvOn = false;
      if (ws !== sock) return;
      if (!opened && mode !== "relay") {
        mode = "peer";
        connectPeer();
        return;
      }
      status("⚠ ขาดการเชื่อมต่อ — กำลังต่อใหม่…", "err");
      retryTimer = setTimeout(connect, 3e3);
    };
  }
  function connectPeer() {
    if (conn && conn.open) return;
    status("⏳ กำลังเชื่อมต่อจอเล่น ห้อง " + room + "…");
    if (!window.Peer) {
      status("⚠ เบราว์เซอร์นี้เชื่อมต่อไม่ได้", "err");
      return;
    }
    if (!peer || peer.destroyed) {
      peer = new Peer();
      peer.on("open", openConn);
      peer.on("disconnected", () => {
        try {
          peer.reconnect();
        } catch (e) {
        }
      });
      peer.on("error", (e) => {
        if (e.type === "peer-unavailable") noTv();
        else status("⚠ เชื่อมต่อไม่ได้ (" + e.type + ") — กำลังลองใหม่", "err");
        retry();
      });
    } else if (peer.open) openConn();
  }
  function openConn() {
    conn = peer.connect(PEER_PREFIX + room, { reliable: true });
    conn.on("open", () => {
      okMsg();
      conn.send({ t: "sync" });
    });
    conn.on("data", onState);
    conn.on("close", () => {
      status("⚠ ขาดการเชื่อมต่อ — กำลังต่อใหม่…", "err");
      retry();
    });
    conn.on("error", retry);
  }
  function retry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, 3e3);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !isOpen()) connect();
  });
  function rawSend(m) {
    if (mode === "relay") {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    } else if (conn && conn.open) conn.send(m);
  }
  function send(m) {
    if (isOpen()) {
      rawSend(m);
      return true;
    }
    toast("ยังไม่ได้เชื่อมต่อจอเล่น");
    connect();
    return false;
  }
  function onState(d) {
    if (d && d.t === "ncnResults") return onNick(d);
    if (!d || d.t !== "state") return;
    last = d;
    $("#nowTitle").textContent = d.current ? d.current.title : "— ยังไม่มีเพลง —";
    const isN = d.current && d.current.src === "ncn";
    document.querySelectorAll(".nc").forEach((b) => {
      b.hidden = !isN;
    });
    $("#nowSub").textContent = [d.current && d.current.by ? "🎤 " + d.current.by : "", isN ? d.ncnStatus || "" : ""].filter(Boolean).join(" · ");
    $("#btnPlay").textContent = d.current && !d.paused ? "⏸" : "▶️";
    $("#qcount").textContent = d.queue.length;
    $("#queue").innerHTML = d.queue.length ? d.queue.map((s, i) => '\n        <li>\n          <div class="num">'.concat(i + 1, "</div>\n          ").concat(s.src === "ncn" ? '<div class="nthumb">🎹<small>'.concat(esc(s.key || ""), "</small></div>") : '<img src="https://i.ytimg.com/vi/'.concat(esc(s.id), '/mqdefault.jpg" alt="" loading="lazy">'), '\n          <div class="info"><div class="t">').concat(esc(s.title), '</div><div class="m">').concat(s.by ? '<span class="by">🎤 '.concat(esc(s.by), "</span> ") : "").concat(s.src === "ncn" ? '<span class="nb">Nick</span>' : "").concat(esc(fmtTime(s.duration)), "</div></div>\n          ").concat(starBtn(s.id), '\n          <button class="rm" data-i="').concat(i, '" data-id="').concat(esc(s.id), '">✕</button>\n        </li>')).join("") : '<div class="empty">ยังไม่มีเพลงในคิว</div>';
  }
  $("#queue").addEventListener("click", (e) => {
    const st = e.target.closest(".star");
    if (st) {
      toggleFav(last.queue[[...$("#queue").children].indexOf(st.closest("li"))]);
      onState(last);
      if (results.length) renderResults();
      return;
    }
    const b = e.target.closest(".rm");
    if (!b) return;
    if (send({ t: "remove", id: b.dataset.id, i: +b.dataset.i })) toast("ลบออกจากคิวแล้ว");
  });
  $("#btnPlay").onclick = () => send({ t: "pause" });
  $("#btnMelody").onclick = () => send({ t: "melody" });
  $("#btnKeyUp").onclick = () => send({ t: "key", d: 1 });
  $("#btnKeyDown").onclick = () => send({ t: "key", d: -1 });
  $("#btnNext").onclick = () => {
    if (send({ t: "next" })) toast("⏭ เพลงถัดไป");
  };
  const settings = store.get("karaoke.web.settings", {});
  const apiKey = settings.apiKey || CFG.apiKey || "";
  const searchUrl = (CFG.searchUrl || "").replace(/\/+$/, "");
  $("#suffix").checked = store.get("karaoke.remote.suffix", true);
  $("#suffix").onchange = () => store.set("karaoke.remote.suffix", $("#suffix").checked);
  let results = [], sel = 0, lastQ = null, showingFavs = false, searchSeq = 0;
  const EMBED = new URLSearchParams(location.search).get("embed") === "1";
  const fineKb = EMBED || window.matchMedia && matchMedia("(pointer: fine)").matches;
  let ridSeq = 0;
  const pending = /* @__PURE__ */ new Map();
  function searchNick(q) {
    if (!isOpen() || !last.nick) return Promise.resolve([]);
    const rid = ++ridSeq;
    return new Promise((res) => {
      pending.set(rid, res);
      rawSend({ t: "ncnSearch", q, rid });
      setTimeout(() => {
        if (pending.has(rid)) {
          pending.delete(rid);
          res([]);
        }
      }, 4e3);
    });
  }
  function onNick(d) {
    const r = pending.get(d.rid);
    if (r) {
      pending.delete(d.rid);
      r(d.results || []);
    }
  }
  $("#form").addEventListener("submit", (e) => {
    e.preventDefault();
    doSearch();
  });
  async function doSearch() {
    let q = $("#q").value.trim();
    if (!q) return;
    lastQ = q;
    sel = 0;
    showingFavs = false;
    $("#resultsTitle").textContent = "ผลการค้นหา";
    $("#btnFavs").classList.remove("on");
    const nickP = searchNick(q);
    if (!fineKb) $("#q").blur();
    if ($("#suffix").checked && !/karaoke|คาราโอเกะ/i.test(q)) q += " karaoke";
    $("#resultsTitle").hidden = false;
    $("#results").innerHTML = '<div class="empty">กำลังค้นหา…</div>';
    const seq = ++searchSeq;
    const [nick, yt] = await Promise.all([nickP, search(q).then((r) => ({ r }), (err) => ({ err }))]);
    if (showingFavs || seq !== searchSeq) return;
    results = nick.concat(yt.r || []);
    if (results.length || !yt.err) renderResults();
    else $("#results").innerHTML = '<div class="empty">⚠ '.concat(esc(yt.err.message), "</div>");
  }
  async function search(q) {
    if (searchUrl) {
      try {
        const r2 = await fetch(searchUrl + "/?q=" + encodeURIComponent(q)).then((r3) => r3.json());
        if (r2.error) throw new Error(r2.error);
        return r2.results || [];
      } catch (e) {
        if (!apiKey) throw new Error("ค้นหาไม่สำเร็จ: " + e.message);
      }
    }
    if (!apiKey) throw new Error("ยังไม่ได้ตั้งค่าการค้นหา (searchUrl / API key) ใน config.js");
    const p = new URLSearchParams({ part: "snippet", type: "video", videoEmbeddable: "true", maxResults: "20", q, key: apiKey });
    const r = await fetch("https://www.googleapis.com/youtube/v3/search?" + p).then((r2) => r2.json());
    if (r.error) throw new Error(r.error.message || "ค้นหาไม่สำเร็จ");
    return (r.items || []).filter((i) => i.id && i.id.videoId).map((i) => ({
      id: i.id.videoId,
      title: decode(i.snippet.title),
      channel: decode(i.snippet.channelTitle),
      duration: 0
    }));
  }
  function renderResults() {
    $("#results").innerHTML = results.length ? results.map((r, i) => '\n      <li class="'.concat(i === sel ? "sel" : "", '">\n        ').concat(r.src === "ncn" ? '<div class="nthumb">🎹<small>'.concat(esc(r.key || ""), "</small></div>") : '<img src="https://i.ytimg.com/vi/'.concat(esc(r.id), '/mqdefault.jpg" alt="" loading="lazy">'), '\n        <div class="info"><div class="t">').concat(esc(r.title), '</div><div class="m">').concat(r.src === "ncn" ? '<span class="nb">Nick</span>' : "").concat(esc(fmtTime(r.duration)), " ").concat(r.channel ? "· " + esc(r.channel) : "", "</div></div>\n        ").concat(starBtn(r.id), '\n        <div class="acts">\n          <button class="add" data-i="').concat(i, '">+ จอง</button>\n          <button class="now" data-i="').concat(i, '">▶ เลย</button>\n        </div>\n      </li>')).join("") : '<div class="empty">'.concat(showingFavs ? "ยังไม่มีเพลงโปรด — แตะ ☆ ที่เพลงที่ชอบเพื่อเก็บไว้ตรงนี้" : "ไม่พบเพลง", "</div>");
  }
  function addSong(r, now) {
    if (!r) return;
    if (r.src === "ncn" && isOpen() && !last.nick) return toast("จอเล่นยังไม่ได้เชื่อมคลังเพลง Nick");
    if (send({ t: "add", song: { id: r.id, title: r.title, channel: r.channel, duration: r.duration, src: r.src, key: r.key || "", by: EMBED ? "" : store.get(NAME_KEY, "") }, now })) {
      toast(now ? "▶ เล่นทันที: " + r.title : "✔ จองแล้ว (คิวที่ ".concat(last.queue.length + 1, ")"));
    }
  }
  $("#results").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.classList.contains("star")) {
      toggleFav(results[[...$("#results").children].indexOf(b.closest("li"))]);
      renderResults();
      onState(last);
      return;
    }
    addSong(results[+b.dataset.i], b.classList.contains("now"));
  });
  function showFavs() {
    showingFavs = true;
    lastQ = null;
    sel = 0;
    results = favs.slice();
    $("#resultsTitle").hidden = false;
    $("#resultsTitle").textContent = "⭐ เพลงโปรดของฉัน";
    $("#btnFavs").classList.add("on");
    renderResults();
  }
  function hideFavs() {
    showingFavs = false;
    results = [];
    $("#btnFavs").classList.remove("on");
    $("#resultsTitle").hidden = true;
    $("#results").innerHTML = "";
  }
  $("#btnFavs").onclick = () => showingFavs ? hideFavs() : showFavs();
  $("#favCount").textContent = favs.length;
  const NAME_KEY = "karaoke.remote.name";
  function renderName() {
    $("#btnName").textContent = "🎤 " + (store.get(NAME_KEY, "") || "ใส่ชื่อ");
  }
  function askName() {
    $("#nameInput").value = store.get(NAME_KEY, "") || "";
    $("#nameBox").hidden = false;
    $("#nameInput").focus();
  }
  function saveName(v) {
    store.set(NAME_KEY, String(v).trim().slice(0, 20));
    $("#nameBox").hidden = true;
    $("#nameInput").blur();
    renderName();
  }
  $("#btnName").onclick = askName;
  $("#nameForm").addEventListener("submit", (e) => {
    e.preventDefault();
    saveName($("#nameInput").value);
  });
  $("#nameSkip").onclick = () => saveName(store.get(NAME_KEY, "") || "");
  renderName();
  if (EMBED) $("#btnName").hidden = true;
  else if (store.get(NAME_KEY, null) === null) askName();
  function moveSel(d) {
    if (!results.length) return;
    sel = (sel + d + results.length) % results.length;
    renderResults();
    const li = $("#results").children[sel];
    if (li && li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
  }
  document.addEventListener("keydown", (e) => {
    if (!e.isComposing) handleKey(e);
  });
  window.remoteKey = (key, mods) => {
    const m = mods || {};
    handleKey({ key, ctrlKey: !!m.ctrl, metaKey: false, altKey: false, shiftKey: !!m.shift, preventDefault() {
    }, fromParent: true });
  };
  function handleKey(e) {
    if (document.activeElement === $("#nameInput")) return;
    const q = $("#q"), k = e.key, inQ = document.activeElement === q || e.fromParent && k === "Enter";
    if (k === "ArrowDown" && !e.shiftKey && results.length) {
      e.preventDefault();
      moveSel(1);
      return;
    }
    if (k === "ArrowUp" && !e.shiftKey && results.length) {
      e.preventDefault();
      moveSel(-1);
      return;
    }
    if (k === "Enter" && inQ) {
      e.preventDefault();
      const v = q.value.trim();
      if (v && v !== lastQ) doSearch();
      else if (results.length && (fineKb || !showingFavs)) {
        addSong(results[sel], e.ctrlKey || e.metaKey);
        q.value = "";
        lastQ = null;
      }
      return;
    }
    if (k === "Backspace" && e.fromParent) {
      q.value = q.value.slice(0, -1);
      return;
    }
    if (k === "Escape") {
      if (inQ && q.value) {
        q.value = "";
        lastQ = null;
      } else q.blur();
      return;
    }
    if (e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) {
      e.preventDefault();
      send({ t: "key", d: k === "ArrowUp" ? 1 : -1 });
      return;
    }
    if (inQ || document.activeElement && document.activeElement.tagName === "INPUT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === " ") {
      e.preventDefault();
      send({ t: "pause" });
      return;
    }
    if (k === "End") {
      e.preventDefault();
      if (send({ t: "next" })) toast("⏭ เพลงถัดไป");
      return;
    }
    if (k === "Tab") {
      e.preventDefault();
      send({ t: "melody" });
      return;
    }
    if (k.length === 1) {
      e.preventDefault();
      q.focus();
      q.value += k;
    }
  }
  window.typeChar = (ch) => {
    const q = $("#q");
    q.focus();
    q.value += ch;
  };
  if (EMBED) setTimeout(() => $("#q").focus(), 300);
  $("#btnFull").onclick = () => {
    if (send({ t: "fullscreen" })) toast("📺 สั่งจอเล่นให้เต็มจอแล้ว");
  };
  if (favs.length) showFavs();
  connect();
})();
