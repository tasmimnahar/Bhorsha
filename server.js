const express = require('express'), fs = require('fs'), LOCAL = require('./local_grade');
const app = express(); app.use(express.json({ limit: '12mb' })); app.use(express.static('public'));
const DB = 'data/db.json';
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : { listings: [], offers: [], disputes: [] };
const save = () => fs.writeFileSync(DB, JSON.stringify(db, null, 1));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// ---- Price "database": data/prices.csv (DAM retail, Dhaka, 18.11.2026). Re-read on every call, so edit CSV = update DB.
const N = v => (v === '' || v === undefined ? null : +v);
function prices() {
  const [h, ...rows] = fs.readFileSync('data/prices.csv', 'utf8').trim().split(/\r?\n/);
  const cols = h.split(',');
  return rows.map(r => { const o = {}; r.split(',').forEach((v, i) => o[cols[i]] = v);
    ['min','max','lm_min','lm_max','ly_min','ly_max'].forEach(k => o[k] = N(o[k]));
    o.perishable = o.perishable === '1'; o.en = o.en.split('|'); return o; });
}
const MULT = { A: 1.05, B: 1, C: 0.85, REJECT: 0.5 };
function fair(p, grade) {   // retail range -> estimated farm-gate range (ratio is an ASSUMPTION, see README)
  if (!p || p.min == null) return null;
  const r = +process.env.FARMGATE_RATIO || 0.65, m = MULT[grade] ?? 1;
  const low = p.min * r * m, high = p.max * r * m;
  return { low, high, mid: (low + high) / 2, retail_mid: (p.min + p.max) / 2 };
}
const pct = (a, b) => (b ? ((a - b) / b) * 100 : null);
const priceBlock = (p, grade) => { const f = fair(p, grade); return f && { id: p.id, bn: p.bn, unit: p.unit, fair: f, retail: [p.min, p.max], date: '18.11.2026', source: 'DAM, ঢাকা খুচরা বাজার' }; };

// ---- AI looks and MEASURES; the server decides the grade by fixed rules (AI is not allowed to "feel" a grade)
const PROMPT = ids => `You are a strict Bangladeshi agricultural produce inspector. Examine the photo piece by piece.
Return ONLY JSON (no markdown):
{"usable":bool,
"candidates":[{"id":one of [${ids}] or "other","en":str,"bn":str,"p":0-1}],  // top 3 crop guesses, p sums to 1
"form":"fresh produce|paddy with husk|milled rice|other",
"sound_percent":0-100,"damaged_percent":0-100,"spoiled_percent":0-100,   // must sum to 100 (share of visible produce)
"mould_spreading":bool,"uniform_size":bool,"uniform_colour":bool,
"image":{"sharp":bool,"light":"good|dark|glare","fills_frame":bool},
"defects":[short Bangla phrases],"reason_bn":"2 simple Bangla sentences: what you SAW (colour, spots, softness, mould, holes) and why","shelf_life_days":int,"advice_bn":"1 Bangla sentence"}
Definitions: spoiled = rot, mould, mushy/soft black or brown patches, water-soaked, fermented, slimy. damaged = cracks, cuts, insect holes, bruises, scars, shrivelled, wilted but not rotten. sound = none of these.
ROT CUES (look hard for these): dull/matte skin where it should be glossy, wrinkled or shrivelled skin, soft sunken or collapsed spots, brown/black/dark patches, water-soaked or oily patches, white/grey/green fuzz (mould), leaking liquid, brown dried-out or mouldy calyx/stem, hollow or discoloured cut ends. A fresh item is glossy, firm, evenly coloured. Brinjal: fresh = shiny deep purple/green skin and green calyx; rotten = brown/dull skin, wrinkles, soft sunken brown or black areas, mouldy or brown calyx. One clearly rotten piece must be counted in spoiled_percent.
Be honest and conservative: real farm photos almost always contain some defects; 100% sound is rare. Look carefully for rot at the bottom/back and between pieces. Do NOT be generous.
Crop identity: paddy (ধান) has husked golden grains, often on stalks or in sacks; milled rice (চাল) is white/clean grains; potato (আলু) is brown tuber without leaves; brinjal (বেগুন) is glossy purple/green fruit with calyx. p must reflect true uncertainty (use e.g. 0.55/0.35/0.10 when unsure).
If blurry, dark, not produce, or you cannot judge, set usable=false.`;

const SKEPTIC = prev => `You are a second, deliberately sceptical produce inspector. A first inspector reported: ${prev}. First inspectors are usually too kind and miss rot. Re-examine the photo piece by piece, enlarge mentally, and find anything they missed (see rot cues: dull/wrinkled skin, soft sunken spots, brown/black patches, mould, brown calyx).
Return ONLY JSON: {"sound_percent":0-100,"damaged_percent":0-100,"spoiled_percent":0-100,"mould_spreading":bool,"missed":[short Bangla phrases],"reason_bn":"2 simple Bangla sentences about what you actually see"} (the three percents sum to 100). Give your honest numbers, not a compromise.`;

function gradeOf(g) {
  const sp = g.spoiled_percent || 0, sound = g.sound_percent || 0;
  if (sp >= 40 || sound < 40) return 'REJECT';
  if (sp > 10 || sound < 70 || (g.mould_spreading && sp >= 5)) return 'C';
  if (sp > 0 || sound < 90 || g.mould_spreading) return 'B';
  return 'A';
}

async function vision(b64, mime, text) {
  if (process.env.DEMO === '1') return { usable: true, candidates: [{ id: 'tomato', en: 'tomato', bn: 'টমেটো', p: 0.9 }, { id: 'brinjal', en: 'brinjal', bn: 'বেগুন', p: 0.1 }], sound_percent: 80, damaged_percent: 12, spoiled_percent: 8, mould_spreading: false, image: { sharp: true, light: 'good', fills_frame: true }, defects: ['ছোট দাগ'], reason_bn: 'DEMO: বেশিরভাগ ভালো, কিছু দাগ আছে।', shelf_life_days: 3, advice_bn: 'দ্রুত বিক্রি করুন।' };
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.MODEL || 'claude-sonnet-5-5', max_tokens: 1100, 
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: b64 } }, { type: 'text', text }] }] }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'AI error');
  const t = j.content.map(c => c.text || '').join('');
  return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1).replace(/\/\/[^\n]*/g, ''));
}

// Claude is used only when a real key is set; otherwise the trained in-browser model answers alone.
const hasKey = () => !!process.env.ANTHROPIC_API_KEY && !/x{4}/.test(process.env.ANTHROPIC_API_KEY) && process.env.DEMO !== '1';

app.post('/api/grade', async (req, res) => {
  try {
    const list = prices(), { image, mime, q = {}, local } = req.body;
    // 1) Our own model is sure about a crop it knows -> use it (free, works without internet AI).
    // 2) Otherwise ask Claude if a key is set. 3) No key -> model answer, and the farmer confirms the crop.
    if (local && (LOCAL.confident(local) || !hasKey())) {
      const g = LOCAL.fromLocal(local, list, q);
      return res.json(finish(g, list, q, false));
    }
    if (!hasKey() && process.env.DEMO !== '1') return res.status(503).json({ error: 'AI মডেল লোড হয়নি — ইন্টারনেট চালু রেখে পেজটা রিফ্রেশ করুন।' });
    let g;
    try { g = await vision(image, mime || 'image/jpeg', PROMPT(list.map(p => p.id + ':' + p.en[0]).join(','))); }
    catch (e) {   // Claude down / key wrong / no credit -> still answer with our own model
      if (!local) throw e;
      console.error('Claude failed, using local model:', e.message);
      return res.json(finish(LOCAL.fromLocal(local, list, q), list, q, false));
    }
    g.source = 'claude';
    if (process.env.DEMO !== '1') try {   // second, sceptical pass: keep the WORSE of the two judgements
      const k = await vision(image, mime || 'image/jpeg', SKEPTIC(JSON.stringify({ sound: g.sound_percent, damaged: g.damaged_percent, spoiled: g.spoiled_percent, defects: g.defects })));
      g.spoiled_percent = Math.max(g.spoiled_percent || 0, k.spoiled_percent || 0);
      g.damaged_percent = Math.max(g.damaged_percent || 0, k.damaged_percent || 0);
      g.sound_percent = Math.max(0, 100 - g.spoiled_percent - g.damaged_percent);
      g.mould_spreading = g.mould_spreading || k.mould_spreading;
      g.defects = [...new Set([...(g.defects || []), ...(k.missed || [])])];
      if ((k.spoiled_percent || 0) > 0 && k.reason_bn) g.reason_bn = k.reason_bn;
    } catch (e) { console.error('skeptic pass failed', e.message); }
    res.json(finish(g, list, q, true));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// shared by both paths: image quality, crop choice, grade, price
function finish(g, list, q, fromClaude) {
    // image quality = AI flags + objective phone-side measurements (sharpness, brightness)
    const im = g.image || {}, tips = []; let iq = 100;
    if (!im.sharp || q.blur < 40) { iq -= 35; tips.push('ছবি ঝাপসা — ফোন স্থির রেখে আবার তুলুন'); }
    if (im.light === 'dark' || q.bright < 55) { iq -= 25; tips.push('আলো কম — দিনের আলোয় তুলুন'); }
    if (im.light === 'glare' || q.bright > 225) { iq -= 15; tips.push('আলো খুব বেশি/ঝলক — ছায়ায় তুলুন'); }
    if (!im.fills_frame) { iq -= 15; tips.push('ফসলের কাছ থেকে তুলুন, ছবি ভরে ফসল রাখুন'); }
    if (!g.usable && fromClaude) { iq = Math.min(iq, 30); tips.push('ছবিতে ফসল বোঝা যাচ্ছে না'); }
    if (!g.usable && !fromClaude) tips.push('ফসলটা চেনা যায়নি — নিচ থেকে বেছে দিন, অথবা কাছ থেকে আবার তুলুন');
    const c = (g.candidates || []).sort((a, b) => b.p - a.p), top = c[0] || {}, margin = top.p - (c[1]?.p || 0);
    g.candidates = c.slice(0, 3);
    if (c.length) { g.crop_bn = top.bn; g.crop_en = top.en; g.price_id = top.id; }
    if (fromClaude) g.grade = gradeOf(g);   // the model path already chose its grade
    g.product_score = g.model_score ?? Math.round(Math.max(0, (g.sound_percent || 0) - (g.spoiled_percent || 0) * 0.5));
    g.image_quality = Math.max(0, iq); g.tips = tips;
    g.reliability = iq < 50 || margin < 0.25 ? 'low' : iq < 75 || margin < 0.5 ? 'mid' : 'high';
    if (g.grade_reliability === 'low' || (g.grade_reliability === 'mid' && g.reliability === 'high')) g.reliability = g.grade_reliability;
    // the model path keeps going with a crop picker instead of forcing a retake when only the crop is unclear
    g.retake = fromClaude ? (!g.usable || iq < 50) : iq < 50;
    g.need_confirm = g.need_confirm || margin < 0.5 || !g.usable;
    const p = list.find(x => x.id === g.price_id);
    g.price = p ? priceBlock(p, g.grade) : null;
    delete g.confidence;
    return g;
}
app.get('/api/fair/:id', (req, res) => res.json({ price: priceBlock(prices().find(x => x.id === req.params.id), req.query.grade) }));

// ---- Deterministic middleman score (no AI in money maths)
app.post('/api/score', (req, res) => {
  const { price_id, grade = 'B', offer, qty = 1, rain = 0 } = req.body;
  const p = prices().find(x => x.id === price_id); if (!p) return res.status(404).json({ error: 'দাম পাওয়া যায়নি' });
  const f = fair(p, grade); if (!f) return res.status(400).json({ error: 'এই ফসলের সরকারি দাম নেই' });
  const gap = ((f.mid - offer) / f.mid) * 100, loss = Math.max(0, (f.mid - offer) * qty);
  const verdict = gap <= 5 ? 'fair' : gap <= 20 ? 'low' : 'unfair';
  const lm = p.lm_min != null ? pct((p.min + p.max) / 2, (p.lm_min + p.lm_max) / 2) : null;
  const ly = p.ly_min != null ? pct((p.min + p.max) / 2, (p.ly_min + p.ly_max) / 2) : null;
  let advice = 'বাজার স্থিতিশীল। ন্যায্য দামের কাছাকাছি হলে বিক্রি করুন।';
  if (p.perishable && rain >= 50) advice = 'বৃষ্টির সম্ভাবনা বেশি, ফসল পচনশীল — আজই বিক্রি করুন।';
  else if (lm > 5 && !p.perishable) advice = 'দাম বাড়ছে — ২-৩ দিন অপেক্ষা করলে ভালো দাম পেতে পারেন।';
  else if (lm < -5) advice = 'দাম কমছে — বেশি দেরি না করাই ভালো।';
  res.json({ fair: f, gap, loss, verdict, trend_month: lm, trend_year: ly, advice,
    steps: [`ন্যায্য দাম (গড়) = ${f.mid.toFixed(1)} ৳`, `ব্যবধান % = (${f.mid.toFixed(1)} − ${offer}) ÷ ${f.mid.toFixed(1)} × ১০০ = ${gap.toFixed(1)}%`, `ক্ষতি = (${f.mid.toFixed(1)} − ${offer}) × ${qty} = ${loss.toFixed(0)} ৳`] });
});

app.get('/api/prices', (_, res) => res.json(prices()));
app.post('/api/dispute', (req, res) => { db.disputes.push({ ...req.body, at: new Date() }); save(); res.json({ ok: true }); });

// ---- Listings & offers
app.get('/api/listings', (_, res) => { const list = prices();
  res.json(db.listings.map(l => { const p = list.find(x => x.id === l.price_id), f = p && fair(p, l.grade);
    return { ...l, fair_mid: f?.mid, offers: db.offers.filter(o => o.listing_id === l.id).map(o => ({ ...o, verdict: f ? (o.price >= f.mid * 0.95 ? 'fair' : o.price >= f.mid * 0.8 ? 'low' : 'unfair') : null })) }; })); });
app.post('/api/listings', (req, res) => { const l = { id: uid(), ...req.body, at: new Date() }; db.listings.push(l); save(); res.json(l); });
app.post('/api/offers', (req, res) => { const o = { id: uid(), status: 'pending', ...req.body }; db.offers.push(o); save(); res.json(o); });
app.post('/api/offers/:id/:action', (req, res) => { const o = db.offers.find(x => x.id === req.params.id); if (!o) return res.sendStatus(404);
  o.status = req.params.action; if (req.body.counter) o.counter = req.body.counter; save(); res.json(o); });

app.listen(3000, () => console.log('Bhorsha → http://localhost:3000'));
