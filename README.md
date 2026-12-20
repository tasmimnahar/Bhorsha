# ভরসা (Bhorsha)
1. Node 20.6+ → `npm install` → copy `.env.example` to `.env`, put ANTHROPIC_API_KEY (or DEMO=1 to test UI without a key) → `npm start` → http://localhost:3000
2. Price DB = `data/prices.csv`. Daily: copy new numbers from the DAM report into the CSV (columns: min,max = today; lm_* = last month; ly_* = last year). No restart needed.
3. DAM PDF is RETAIL (Dhaka). Farm-gate fair price = retail x FARMGATE_RATIO (0.65 default, an assumption - replace with real wholesale data/interview results) x grade factor (A 1.05, B 1, C 0.85, reject 0.5).
4. Camera/mic need HTTPS or localhost. Use Chrome for Bangla voice.
5. Own AI model (no API key needed): `public/model/bhorsha.onnx` runs in the phone browser (onnxruntime-web from jsdelivr). If it is sure about a crop it knows, the server uses its answer (`local_grade.js`); otherwise Claude is asked if a key is set; if not, the farmer picks the crop. Details, data sources and test results: `MODEL_CARD.md`. Retrain: `training/`.
