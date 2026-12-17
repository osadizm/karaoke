// Karaoke search — Cloudflare Worker
// ตัวกลางค้นหาเพลงจาก YouTube โดยไม่ต้องใช้ API key (ไม่ติดโควตา 100 ครั้ง/วัน)
// วิธีใช้: วางโค้ดนี้ทั้งไฟล์ใน Cloudflare Workers แล้ว Deploy
// เรียกใช้:  https://<ชื่อ worker>.<ชื่อบัญชี>.workers.dev/?q=ชื่อเพลง

// เว็บที่อนุญาตให้เรียกใช้ (กันเว็บอื่นมาใช้โควตาของคุณ) — เพิ่มได้ตามต้องการ
const ALLOWED_ORIGINS = [
  'https://osadizm.github.io',
  'http://localhost',
  'http://127.0.0.1',
];

const YT_CLIENT = { clientName: 'WEB', clientVersion: '2.20251215.01.00', hl: 'th', gl: 'TH' };

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.some(o => origin === o || origin.startsWith(o + ':'));
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
      status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra },
    });

    // เรียกจากเบราว์เซอร์ของเว็บอื่น → ไม่อนุญาต (เปิดตรง ๆ ในแถบที่อยู่เพื่อทดสอบได้)
    if (origin && !allowed) return json({ error: 'origin not allowed' }, 403);

    const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 120);
    if (!q) return json({ ok: true, hint: 'ใส่ ?q=ชื่อเพลง เพื่อค้นหา' });

    try {
      const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'th,en;q=0.8',
        },
        // params "EgIQAQ==" = กรองเฉพาะวิดีโอ (ไม่เอาช่อง/เพลย์ลิสต์)
        body: JSON.stringify({ context: { client: YT_CLIENT }, query: q, params: 'EgIQAQ==' }),
      });
      if (!r.ok) return json({ error: 'YouTube ตอบกลับ ' + r.status }, 502);
      const data = await r.json();
      const results = extract(data).slice(0, 25);
      return json({ results }, 200, { 'Cache-Control': 'public, max-age=3600' });
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },
};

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
