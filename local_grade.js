// ---- Bhorsha's own trained model (runs in the phone's browser, see public/model/).
// The browser sends its output here as `local`; this file turns it into the same
// JSON shape the Claude path returns, so the page shows it the same way.
// Trained only on public datasets (see public/model/MODEL_CARD.md). It knows a fixed list of crops.

// Crops whose GRADE the model was trained on (fresh / semi-fresh / rotten photos existed for these).
const GRADE_TRAINED = ['tomato', 'potato', 'brinjal', 'cucumber', 'bitter_gourd', 'raw_papaya', 'banana', 'orange', 'pineapple'];
// Crops the model knows that have no row in prices.csv yet (add a CSV row to show their price).
const EXTRA_NAMES = { orange: 'কমলা', pineapple: 'আনারস', other: 'অন্য কিছু' };
const CROP_MIN_P = 0.6;      // below this the farmer is asked to pick the crop
const OTHER_MAX_P = 0.5;     // above this the photo is treated as "not a known crop"

const ADVICE = {
  A: 'ভালো মানের ফসল — ন্যায্য দামের নিচে বিক্রি করবেন না।',
  B: 'কিছু দাগ বা নরম ভাব থাকতে পারে — খারাপগুলো আলাদা করে দ্রুত বিক্রি করুন।',
  C: 'পচনের লক্ষণ দেখা যাচ্ছে — ভালোগুলো বেছে আলাদা করুন, আজই বিক্রি করুন।'
};

const pctBn = p => Math.round(p * 100);

// Is the browser model sure enough to answer on its own?
function confident(local) {
  if (!local || !Array.isArray(local.crops) || !local.grade) return false;
  const top = local.crops[0];
  return top && top.id !== 'other' && top.p >= CROP_MIN_P;
}

function fromLocal(local, list, q = {}) {
  const crops = (local.crops || []).slice().sort((a, b) => b.p - a.p);
  const name = id => (list.find(x => x.id === id) || {}).bn || EXTRA_NAMES[id] || id;
  const other = (crops.find(c => c.id === 'other') || {}).p || 0;
  const known = crops.filter(c => c.id !== 'other');
  const top = known[0] || { id: 'other', p: 0 };
  const margin = top.p - (known[1]?.p || 0);
  const gA = local.grade.A || 0, gB = local.grade.B || 0, gC = local.grade.C || 0;
  const grade = gC >= gA && gC >= gB ? 'C' : gB >= gA ? 'B' : 'A';
  const gradeTrained = GRADE_TRAINED.includes(top.id);
  const usable = other < OTHER_MAX_P && top.p >= 0.3;

  const g = {
    source: 'model',
    usable,
    candidates: known.slice(0, 3).map(c => ({ id: c.id, bn: name(c.id), en: c.id, p: c.p })),
    crop_bn: name(top.id), crop_en: top.id, price_id: top.id,
    grade,
    // For the model these are PROBABILITIES of each grade, not shares of the pile.
    // The page labels them that way when source === 'model'.
    sound_percent: pctBn(gA), damaged_percent: pctBn(gB), spoiled_percent: pctBn(gC),
    grade_probs: { A: gA, B: gB, C: gC },
    defects: gC >= 0.3 ? ['পচনের লক্ষণ'] : gB >= 0.4 ? ['দাগ/নরম ভাব থাকতে পারে'] : [],
    reason_bn: `ভরসার নিজস্ব মডেল ছবিটাকে ${name(top.id)} হিসেবে চিনেছে (${pctBn(top.p)}% নিশ্চিত)। ` +
      `ভালো (A) হওয়ার সম্ভাবনা ${pctBn(gA)}%, মাঝারি (B) ${pctBn(gB)}%, পচা (C) ${pctBn(gC)}%।` +
      (gradeTrained ? '' : ' এই ফসলের মান যাচাইয়ের জন্য মডেলকে আলাদা করে শেখানো হয়নি, তাই গ্রেডটা আনুমানিক।'),
    shelf_life_days: null,
    advice_bn: ADVICE[grade],
    image: { sharp: !(q.blur < 40), light: q.bright < 55 ? 'dark' : q.bright > 225 ? 'glare' : 'good', fills_frame: true },
    model_score: Math.round(100 * gA + 50 * gB),   // 100 = surely A, 50 = surely B, 0 = surely C
    model_version: local.version || null
  };
  g.need_confirm = margin < 0.5 || top.p < CROP_MIN_P;
  if (!usable) {   // not a crop the model knows (e.g. okra): don't guess a name, let the farmer pick
    g.candidates = []; g.crop_bn = 'ফসল চেনা যায়নি'; g.crop_en = null; g.price_id = null; g.need_confirm = true;
    g.advice_bn = 'আগে নিচ থেকে ফসল বেছে দিন। এই গ্রেডটা আনুমানিক — নিজে দেখে মিলিয়ে নিন।';
    g.reason_bn = 'ভরসার মডেল এই ছবিতে চেনা কোনো ফসল নিশ্চিতভাবে খুঁজে পায়নি (মডেল সব ফসল চেনে না, যেমন ঢেঁড়স)। নিচের তালিকা থেকে ফসল বেছে দিন। এই ফসলের গ্রেড মডেলের আনুমানিক হিসাব।';
  }
  // grade is less trustworthy for crops the grade head never saw, or when no grade clearly wins
  const gMax = Math.max(gA, gB, gC);
  g.grade_reliability = !gradeTrained || gMax < 0.5 ? 'low' : gMax < 0.75 ? 'mid' : 'high';
  return g;
}

module.exports = { confident, fromLocal, GRADE_TRAINED };
