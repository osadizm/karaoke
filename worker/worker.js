// Karaoke — Cloudflare Worker
// 1) /?q=...        ค้นหาเพลงจาก YouTube (ไม่ต้องใช้ API key)
// 2) /room/<รหัส>   ตัวกลางรีโมต: มือถือ ⇄ จอเล่น ผ่าน WebSocket (Durable Object) — ใช้ได้กับทีวีที่ไม่รองรับ WebRTC
//
// ติดตั้ง (ต้องมี Node.js):  cd worker  →  npx wrangler login  →  npx wrangler deploy

// เว็บที่อนุญาตให้เรียกใช้ (กันเว็บอื่นมาใช้โควตาของคุณ)
const ALLOWED_ORIGINS = ['https://osadizm.github.io'];
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;
const isAllowed = o => !o || ALLOWED_ORIGINS.includes(o) || LOCAL_ORIGIN.test(o);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const UA_M = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
// YouTube บางครั้งบล็อก (403/429) คำขอจากเซิร์ฟเวอร์ Cloudflare → ลองหลายวิธีตามลำดับ
const CLIENTS = [
  { host: 'www.youtube.com', ua: UA, client: { clientName: 'WEB', clientVersion: '2.20251215.01.00', hl: 'th', gl: 'TH' }, id: '1' },
  { host: 'm.youtube.com', ua: UA_M, client: { clientName: 'MWEB', clientVersion: '2.20251215.01.00', hl: 'th', gl: 'TH' }, id: '2' },
];

// จำผลค้นหาไว้ในหน่วยความจำของ Worker (คำค้นซ้ำ → ตอบทันที)
const memo = new Map();
const MEMO_MS = 6 * 3600e3, MEMO_MAX = 300;

async function viaClient(c, q, signal) {
  const r = await fetch(`https://${c.host}/youtubei/v1/search?prettyPrint=false`, {
    method: 'POST', signal,
    headers: {
      'Content-Type': 'application/json', 'User-Agent': c.ua, 'Accept-Language': 'th,en;q=0.8',
      'Origin': `https://${c.host}`, 'Referer': `https://${c.host}/`,
      'X-YouTube-Client-Name': c.id, 'X-YouTube-Client-Version': c.client.clientVersion,
    },
    body: JSON.stringify({ context: { client: c.client }, query: q, params: 'EgIQAQ==' }),
  });
  if (!r.ok) throw new Error(c.client.clientName + ' ' + r.status);
  const results = extract(await r.json());
  if (!results.length) throw new Error(c.client.clientName + ' empty');
  return { results, via: c.client.clientName };
}
async function viaHtml(q, signal) {
  const r = await fetch('https://www.youtube.com/results?hl=th&gl=TH&sp=EgIQAQ%253D%253D&search_query=' + encodeURIComponent(q), {
    signal, headers: { 'User-Agent': UA, 'Accept-Language': 'th,en;q=0.8', 'Accept': 'text/html' },
  });
  if (!r.ok) throw new Error('HTML ' + r.status);
  const html = await r.text();
  const m = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!m) throw new Error('HTML no data');
  const results = extract(JSON.parse(m[1]));
  if (!results.length) throw new Error('HTML empty');
  return { results, via: 'HTML' };
}

async function searchYouTube(q) {
  const key = q.toLowerCase();
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < MEMO_MS) return { results: hit.results, via: hit.via + '+memo' };
  // ยิงทุกวิธีพร้อมกัน ใช้ผลของวิธีที่สำเร็จก่อน แล้วยกเลิกที่เหลือ
  const ac = new AbortController();
  const tasks = CLIENTS.map(c => viaClient(c, q, ac.signal)).concat(viaHtml(q, ac.signal));
  const errs = [];
  const winner = await new Promise((resolve, reject) => {
    let left = tasks.length;
    tasks.forEach(p => p.then(resolve, e => { errs.push(e.message); if (--left === 0) reject(new Error('all failed')); }));
  }).catch(() => null);
  ac.abort();
  if (!winner) throw new Error('YouTube ไม่ตอบ (' + errs.join(', ') + ') — ลองใหม่อีกครั้ง');
  memo.set(key, { t: Date.now(), results: winner.results, via: winner.via });
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
  return winner;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    // ---------- ตัวกลางรีโมต ----------
    const m = url.pathname.match(/^\/room\/(\d{4,8})$/);
    if (m) {
      if (!isAllowed(origin)) return new Response('origin not allowed', { status: 403 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      if (!env.ROOM) return new Response('ROOM binding missing — deploy ด้วย wrangler', { status: 500 });
      return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(request);
    }

    // ---------- ค้นหาเพลง ----------
    const cors = {
      'Access-Control-Allow-Origin': isAllowed(origin) && origin ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
      status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra },
    });
    if (!isAllowed(origin)) return json({ error: 'origin not allowed' }, 403);

    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (!q) return json({ ok: true, relay: !!env.ROOM, hint: 'ใส่ ?q=ชื่อเพลง เพื่อค้นหา' });

    try {
      const { results, via } = await searchYouTube(q);
      return json({ results: results.slice(0, 25), via }, 200, { 'Cache-Control': 'public, max-age=3600' });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 502);
    }
  },
};

// ---------- ห้องรีโมต: จอเล่น (tv) 1 เครื่อง + มือถือ (remote) หลายเครื่อง ----------
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    // ตอบ ping อัตโนมัติ (กันการเชื่อมต่อหลุด) โดยไม่ต้องปลุก Durable Object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const role = new URL(request.url).searchParams.get('role') === 'tv' ? 'tv' : 'remote';
    const id = crypto.randomUUID().slice(0, 8);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [role, 'id:' + id]);
    server.serializeAttachment({ role, id });
    if (role === 'tv') {
      // จอเล่นใหม่มาแทนตัวเก่า
      for (const old of this.ctx.getWebSockets('tv')) if (old !== server) try { old.close(4000, 'replaced'); } catch { /* ignore */ }
      this.sendTo(server, { t: 'peers', n: this.ctx.getWebSockets('remote').length });
      this.broadcastRemotes({ t: 'tv', on: true });
    } else {
      const tvOn = this.ctx.getWebSockets('tv').length > 0;
      this.sendTo(server, { t: 'tv', on: tvOn });
      const last = await this.ctx.storage.get('state');
      if (last && tvOn) try { server.send(last); } catch { /* ignore */ }
      this.notifyCount();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, msg) {
    if (typeof msg !== 'string' || msg.length > 64000) return;
    const me = ws.deserializeAttachment() || {};
    let d; try { d = JSON.parse(msg); } catch { return; }
    if (me.role === 'tv') {
      if (d.to) {                       // ตอบกลับมือถือเครื่องเดียว
        const to = d.to; delete d.to;
        for (const s of this.ctx.getWebSockets('id:' + to)) this.sendTo(s, d);
      } else {
        if (d.t === 'state') await this.ctx.storage.put('state', JSON.stringify(d));
        this.broadcastRemotes(d);
      }
    } else {
      const tvs = this.ctx.getWebSockets('tv');
      if (!tvs.length) return this.sendTo(ws, { t: 'tv', on: false });
      d.from = me.id;
      for (const s of tvs) this.sendTo(s, d);
    }
  }

  async webSocketClose(ws) { this.left(ws); }
  async webSocketError(ws) { this.left(ws); }

  left(ws) {
    const me = ws.deserializeAttachment() || {};
    try { ws.close(1000, 'bye'); } catch { /* ignore */ }
    if (me.role === 'tv') {
      if (!this.ctx.getWebSockets('tv').some(s => s !== ws)) this.broadcastRemotes({ t: 'tv', on: false });
    } else this.notifyCount(ws);
  }
  notifyCount(skip) {
    const n = this.ctx.getWebSockets('remote').filter(s => s !== skip).length;
    for (const s of this.ctx.getWebSockets('tv')) this.sendTo(s, { t: 'peers', n });
  }
  broadcastRemotes(d) { for (const s of this.ctx.getWebSockets('remote')) this.sendTo(s, d); }
  sendTo(s, d) { try { s.send(JSON.stringify(d)); } catch { /* ignore */ } }
}

function extract(data) {
  const out = [];
  const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  for (const sec of sections) {
    for (const item of sec?.itemSectionRenderer?.contents || []) {
      const v = item.videoRenderer;
      if (!v || !v.videoId) continue;
      if (v.badges?.some(b => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW')) continue;
      out.push({
        id: v.videoId,
        title: text(v.title),
        channel: text(v.ownerText) || text(v.longBylineText),
        duration: toSec(text(v.lengthText)),
        thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
      });
    }
  }
  return out;
}
const text = t => (t ? (t.simpleText || (t.runs || []).map(x => x.text).join('')) : '');
const toSec = s => (s ? s.split(':').reduce((a, n) => a * 60 + (+n || 0), 0) : 0);
