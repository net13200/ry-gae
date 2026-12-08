'use strict';

// ---------- Currencies ----------
const CURRENCIES = [
  { code: 'ILS', name: 'Israeli shekel', flag: '🇮🇱', symbol: '₪', digits: 2 },
  { code: 'USD', name: 'US dollar',      flag: '🇺🇸', symbol: '$', digits: 2 },
  { code: 'EUR', name: 'Euro',           flag: '🇪🇺', symbol: '€', digits: 2 },
  { code: 'GBP', name: 'British pound',  flag: '🇬🇧', symbol: '£', digits: 2 },
  { code: 'SGD', name: 'Singapore dollar', flag: '🇸🇬', symbol: 'S$', digits: 2 },
  { code: 'THB', name: 'Thai baht',      flag: '🇹🇭', symbol: '฿', digits: 2 },
  { code: 'KRW', name: 'Korean won',     flag: '🇰🇷', symbol: '₩', digits: 0 },
  { code: 'JPY', name: 'Japanese yen',   flag: '🇯🇵', symbol: '¥', digits: 0 },
];
const BY_CODE = Object.fromEntries(CURRENCIES.map((c) => [c.code, c]));

// Rough fallback (USD base) so the app works on very first offline launch.
const FALLBACK = { base: 'USD', rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79, SGD: 1.3, THB: 33, KRW: 1400, JPY: 150 }, time: 0, source: 'built-in estimate' };
const RATES_KEY = 'ryogae.rates';
const STATE_KEY = 'ryogae.state';
const STALE_MS = 6 * 60 * 60 * 1000;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let rates = store.get(RATES_KEY) || FALLBACK;
// Saved rates from an older version may lack a newly added currency.
if (!CURRENCIES.every((c) => rates.rates && rates.rates[c.code])) rates = FALLBACK;
// First guess at the user's home currency from the phone's language/region settings.
function guessHome() {
  const euro = /^(AT|BE|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK)$/;
  for (const l of navigator.languages || [navigator.language || '']) {
    const [lang, region = ''] = l.split('-');
    const r = region.toUpperCase();
    if (lang === 'he' || lang === 'iw' || r === 'IL') return 'ILS';
    if (lang === 'ko' || r === 'KR') return 'KRW';
    if (lang === 'ja' || r === 'JP') return 'JPY';
    if (r === 'SG') return 'SGD';
    if (lang === 'th' || r === 'TH') return 'THB';
    if (r === 'GB' || r === 'UK') return 'GBP';
    if (euro.test(r)) return 'EUR';
    if (r === 'US') return 'USD';
  }
  return 'USD';
}
const state = Object.assign({ active: 'USD', amount: 100, scanSrc: 'auto', lastScanSrc: 'JPY', zoom: 1, home: null, cameraFirst: true, usOn: null, usTax: 8.875, usTip: 20 }, store.get(STATE_KEY) || {});
if (!state.home || !CURRENCIES.some((c) => c.code === state.home)) { state.home = guessHome(); store.set(STATE_KEY, state); }
const saveState = () => store.set(STATE_KEY, state);

function convert(amount, from, to) {
  return (amount / rates.rates[from]) * rates.rates[to];
}

function fmt(value, code, withSymbol = false) {
  if (!isFinite(value)) return '';
  const c = BY_CODE[code];
  let digits = c.digits;
  if (digits === 2 && Math.abs(value) >= 10000) digits = 0;
  if (digits === 0 && Math.abs(value) < 1 && value !== 0) digits = 2;
  const s = new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
  return withSymbol ? c.symbol + s : s;
}

function rateStr(r) {
  return r >= 100 ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(r) : String(+r.toPrecision(4));
}

function parseInput(str) {
  const n = parseFloat(String(str).replace(/[^\d.]/g, ''));
  return isFinite(n) ? n : NaN;
}

// ---------- Rates ----------
async function fetchRates() {
  const sources = [
    async () => {
      const r = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
      const j = await r.json();
      if (j.result !== 'success') throw new Error('bad response');
      return { base: 'USD', rates: pick(j.rates), time: j.time_last_update_unix * 1000, source: 'open.er-api.com' };
    },
    async () => {
      const r = await fetch('https://api.frankfurter.app/latest?from=USD&to=ILS,EUR,GBP,SGD,THB,KRW,JPY', { cache: 'no-store' });
      const j = await r.json();
      return { base: 'USD', rates: pick({ USD: 1, ...j.rates }), time: Date.parse(j.date), source: 'ECB (frankfurter.app)' };
    },
  ];
  for (const s of sources) {
    try {
      const data = await s();
      data.fetched = Date.now();
      return data;
    } catch (e) { console.warn('rate source failed', e); }
  }
  throw new Error('All rate sources failed');
}
function pick(all) {
  const out = {};
  for (const c of CURRENCIES) {
    if (!all[c.code]) throw new Error('missing ' + c.code);
    out[c.code] = all[c.code];
  }
  return out;
}

const refreshBtn = document.getElementById('refresh');
const ratesTime = document.getElementById('rates-time');

function showRatesTime() {
  if (!rates.time) { ratesTime.textContent = 'Offline estimate'; return; }
  const d = new Date(rates.time);
  ratesTime.textContent = 'Rates ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

async function updateRates(force = false) {
  if (!force && rates.fetched && Date.now() - rates.fetched < STALE_MS) return;
  refreshBtn.classList.add('spin');
  try {
    rates = await fetchRates();
    store.set(RATES_KEY, rates);
    render();
  } catch {
    ratesTime.textContent = 'Offline — using saved rates';
    refreshBtn.classList.remove('spin');
    return;
  }
  refreshBtn.classList.remove('spin');
  showRatesTime();
}
refreshBtn.addEventListener('click', () => updateRates(true));

// ---------- Prices in copied text (kanji numbers, 만원, symbols) ----------
const KANJI_DIGIT = { '〇': 0, '○': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
const KANJI_UNIT = { '十': 10, '百': 100, '千': 1000 };
const KANJI_BIG = { '万': 1e4, '萬': 1e4, '億': 1e8 };

// "三〇八〇" → 3080 (positional), "二千五百八十" → 2580, "1万2千" → 12000, "千" → 1000.
function kanjiToNumber(s) {
  s = s.replace(/[,，]/g, '');
  if (!/[十百千万萬億]/.test(s)) {
    const d = [...s].map((ch) => (ch in KANJI_DIGIT ? KANJI_DIGIT[ch] : ch)).join('');
    return /^\d+$/.test(d) ? +d : NaN;
  }
  let total = 0, section = 0, num = null;
  for (const ch of s) {
    if (/\d/.test(ch)) num = (num || 0) * 10 + +ch;
    else if (ch in KANJI_DIGIT) num = (num || 0) * 10 + KANJI_DIGIT[ch];
    else if (ch in KANJI_UNIT) { section += (num === null ? 1 : num) * KANJI_UNIT[ch]; num = null; }
    else if (ch in KANJI_BIG) { total += (section + (num || 0)) * KANJI_BIG[ch]; section = 0; num = null; }
    else return NaN;
  }
  return total + section + (num || 0);
}

// Full-width forms (３，０８０円, ￥, ￦, ＄) to their normal equivalents.
function normalizeWidth(t) {
  return t.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/，/g, ',').replace(/．/g, '.').replace(/￥/g, '¥').replace(/￦/g, '₩').replace(/＄/g, '$').replace(/\u3000/g, ' ');
}

// Every price in a piece of text, in order: [{ value, code, raw }]. code may be null when nothing says.
function findPricesInText(text) {
  let t = normalizeWidth(text);
  const found = [];
  const take = (re, fn) => {
    t = t.replace(re, (...m) => {
      const r = fn(m);
      if (r && isFinite(r.value) && r.value > 0) found.push({ ...r, raw: m[0].trim(), at: m[m.length - 2] });
      return ' '.repeat(m[0].length); // keep positions, stop later patterns re-reading this text
    });
  };
  const KN = '[〇○零一二三四五六七八九十百千万萬億0-9,]';
  // Yen with kanji numbers (or mixed like 1万2千円); plain "1,280円" is handled below.
  take(new RegExp(`(?:¥\\s?)?(${KN}*[〇○零一二三四五六七八九十百千万萬億]${KN}*)\\s*円`, 'g'), (m) => ({ value: kanjiToNumber(m[1]), code: 'JPY' }));
  take(new RegExp(`¥\\s?(${KN}*[〇○零一二三四五六七八九十百千万萬億]${KN}*)`, 'g'), (m) => ({ value: kanjiToNumber(m[1]), code: 'JPY' }));
  // Korean 만/천 amounts: 5만원, 1만 2천원, 3천원.
  take(/(\d+(?:[.,]\d+)?)\s?만(?:\s?(\d+)\s?천)?\s?원|(\d+)\s?천\s?원/g,
    (m) => ({ value: m[1] !== undefined ? parseFloat(m[1].replace(',', '.')) * 1e4 + (m[2] ? +m[2] * 1000 : 0) : +m[3] * 1000, code: 'KRW' }));
  // Everything else: symbols/codes before or after a number.
  take(/(S\$|US\$|[$€£¥₩₪฿]|NIS|USD|EUR|GBP|SGD|THB|JPY|KRW|ILS)?\s*(\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(円|원|₪|€|£|฿|บาท|NIS|USD|EUR|GBP|SGD|THB|JPY|KRW|ILS|yen|won|baht|euros?|pounds?)?/gi,
    (m) => {
      const code = symbolToCode(m[1] === 'US$' ? '$' : (m[1] || m[3] || ''));
      return { value: normalizeNumber(m[2]), code: m[1] === 'US$' ? 'USD' : code };
    });
  found.sort((a, b) => a.at - b.at);
  // If any price names its currency, ignore bare numbers (quantities, dates…).
  const marked = found.filter((f) => f.code);
  return (marked.length ? marked : found).map(({ value, code, raw }) => ({ value, code, raw }));
}

// ---------- Converter ----------
const conv = document.getElementById('converter');
const inputs = {};
const rateLabels = {};

for (const c of CURRENCIES) {
  const row = document.createElement('label');
  row.className = 'row';
  row.dataset.code = c.code;
  row.innerHTML = `
    <span class="cur"><span class="flag">${c.flag}</span>
      <span><div class="code">${c.code} <span style="color:var(--muted);font-weight:500">${c.symbol}</span></div>
      <div class="name">${c.name}</div></span></span>
    <input type="text" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="${c.name} amount">
    <span class="rate"></span>`;
  const input = row.querySelector('input');
  input.addEventListener('focus', () => {
    state.active = c.code;
    const v = parseInput(input.value);
    input.value = isFinite(v) && v !== 0 ? String(+v.toFixed(c.digits === 0 ? 0 : 2)) : '';
    markActive();
    // Select now so typing replaces the old amount; iOS sometimes needs it again a frame later —
    // but only if nothing has been typed yet, or the first digit would be selected and overwritten.
    input.select();
    const startValue = input.value;
    requestAnimationFrame(() => { if (input.value === startValue && document.activeElement === input) input.select(); });
  });
  input.addEventListener('input', () => {
    // allow digits, one dot (commas treated as dots for European keyboards)
    let s = input.value.replace(/,/g, '.').replace(/[^\d.]/g, '');
    const i = s.indexOf('.');
    if (i !== -1) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '');
    if (s !== input.value) input.value = s;
    state.active = c.code;
    state.amount = parseInput(s) || 0;
    saveState();
    render(true);
  });
  input.addEventListener('blur', () => render());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  conv.appendChild(row);
  inputs[c.code] = input;
  rateLabels[c.code] = row.querySelector('.rate');
}

const homeSel = document.getElementById('home');
for (const c of CURRENCIES) homeSel.add(new Option(`${c.flag} ${c.code} — ${c.name}`, c.code));
function applyHome() {
  homeSel.value = state.home;
  // Home currency row goes first, the rest keep their order.
  for (const c of [...CURRENCIES].sort((a, b) => (b.code === state.home) - (a.code === state.home))) {
    const row = inputs[c.code].closest('.row');
    row.classList.toggle('home', c.code === state.home);
    conv.appendChild(row);
  }
}
homeSel.addEventListener('change', () => { state.home = homeSel.value; saveState(); applyHome(); if (current) showScan(current.amount, current.detected); });

function markActive() {
  for (const row of conv.children) row.classList.toggle('active', row.dataset.code === state.active);
}

function render(skipActive = false) {
  for (const c of CURRENCIES) {
    rateLabels[c.code].textContent = c.code === state.active ? '' :
      `1 ${state.active} = ${rateStr(convert(1, state.active, c.code))} ${c.code}`;
    if (skipActive && c.code === state.active) continue;
    const v = c.code === state.active ? state.amount : convert(state.amount, state.active, c.code);
    inputs[c.code].value = state.amount ? fmt(v, c.code) : '';
  }
  markActive();
  if (typeof renderUS === 'function') renderUS();
}

// ---------- Camera scanner ----------
const scanner = document.getElementById('scanner');
const video = document.getElementById('video');
const reticle = document.getElementById('reticle');
const statusEl = document.getElementById('scan-status');
const amountEl = document.getElementById('scan-amount');
const convEl = document.getElementById('scan-conv');
const scanUsEl = document.getElementById('scan-us');
const homeEl = document.getElementById('scan-home');
const freezeBtn = document.getElementById('freeze');
const useBtn = document.getElementById('use-value');
const torchBtn = document.getElementById('torch');
const picker = document.getElementById('src-picker');

let stream = null;
let running = false;
let paused = false;
let ocrWorker = null;
let ocrMode = null;               // which parameter set the worker currently has
let ocrQueue = Promise.resolve(); // one recognition at a time (live loop vs frozen-frame analysis)
const OCR_MODES = {
  // '+' so "+300" isn't read as "4300"; block mode copes with a stray partial line.
  live: { tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' },
  // Find every bit of text in a whole frame (letters allowed so foreign text isn't forced into digits).
  scan: { tessedit_char_whitelist: '', tessedit_pageseg_mode: '11' },
  // Automatic page layout (columns, blocks) — complements sparse mode.
  layout: { tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' },
  // Re-read one candidate price as a single line.
  word: { tessedit_char_whitelist: '', tessedit_pageseg_mode: '7' },
};
function withOcr(fn) {
  const run = ocrQueue.then(fn, fn);
  ocrQueue = run.catch(() => {});
  return run;
}
async function recognize(cv, mode) {
  if (ocrMode !== mode) { await ocrWorker.setParameters(OCR_MODES[mode]); ocrMode = mode; }
  return (await ocrWorker.recognize(cv)).data;
}
let ocrLoading = null;
let textDetector = null;
let current = null;          // { amount, code }
let history = [];
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

// Currency picker for scanned prices
for (const code of ['auto', ...CURRENCIES.map((c) => c.code)]) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.dataset.code = code;
  b.textContent = code === 'auto' ? 'Auto' : code;
  b.addEventListener('click', () => {
    state.scanSrc = code;
    if (code !== 'auto') state.lastScanSrc = code;
    saveState();
    updatePicker();
    if (frozen && selectedMark) selectMark(selectedMark);
    else if (current) showScan(current.amount, current.detected);
  });
  picker.appendChild(b);
}
function updatePicker() {
  for (const b of picker.children) b.setAttribute('aria-checked', String(b.dataset.code === state.scanSrc));
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

async function initOcr() {
  if ('TextDetector' in window) {
    try {
      textDetector = new window.TextDetector();
      // Probe: some browsers expose it but throw on use.
      await textDetector.detect(canvas.width ? canvas : (canvas.width = canvas.height = 8, canvas));
      return;
    } catch { textDetector = null; }
  }
  if (ocrWorker) return;
  if (!ocrLoading) {
    ocrLoading = (async () => {
      statusEl.textContent = 'Loading text reader (first time only)…';
      // Served from this site (not a CDN) so the service worker can keep it for offline use.
      await loadScript('vendor/tesseract/tesseract.min.js');
      const base = new URL('vendor/tesseract/', location.href).href;
      ocrWorker = await Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js', corePath: base, langPath: base.replace(/\/$/, ''),
        workerBlobURL: false, gzip: true,
      });
      ocrMode = null;
    })();
  }
  await ocrLoading;
}

async function openScanner() {
  scanner.hidden = false;
  updatePicker();
  current = null; history = [];
  amountEl.textContent = ''; convEl.innerHTML = ''; homeEl.hidden = true; useBtn.disabled = true;
  paused = false; unfreeze();
  statusEl.textContent = 'Starting camera…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, // extra pixels make digital zoom sharper
      audio: false,
    });
  } catch (e) {
    statusEl.textContent = 'Camera unavailable: ' + (e.message || e.name) + '. Allow camera access and try again.';
    return;
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  torchBtn.hidden = !caps.torch;
  if (caps.focusMode && caps.focusMode.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }
  hwZoom = caps.zoom && caps.zoom.max > caps.zoom.min ? caps.zoom : null;
  setZoom(state.zoom || 1);
  try { await initOcr(); } catch {
    statusEl.textContent = 'Could not load the text reader. Check your connection.';
    return;
  }
  statusEl.textContent = 'Fit just the price inside the box';
  running = true;
  loop();
}

function closeScanner() {
  unfreeze();
  running = false;
  scanner.hidden = true;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  torchBtn.classList.remove('on');
}

// ---------- Zoom ----------
// Uses the camera's optical/hardware zoom when the browser exposes it (sharper text for OCR);
// otherwise, or beyond the hardware range, enlarges the preview. The OCR crop follows the
// on-screen box either way, since it is computed from the transformed video rect.
const zoomEl = document.getElementById('zoom');
const zoomVal = document.getElementById('zoom-val');
const MAX_DIGITAL = 6;
let hwZoom = null;
let zoomLevel = 1;
let hwPending = null;

function maxZoom() { return Math.max(MAX_DIGITAL, hwZoom ? hwZoom.max : 0); }

function setZoom(z) {
  zoomLevel = Math.min(maxZoom(), Math.max(1, z));
  let digital = zoomLevel;
  if (hwZoom && stream) {
    const hw = Math.min(hwZoom.max, Math.max(hwZoom.min, zoomLevel));
    digital = zoomLevel / hw;
    // Coalesce rapid pinch updates into one constraint call at a time.
    hwPending = hw;
    if (!setZoom.busy) {
      setZoom.busy = true;
      (async () => {
        while (hwPending !== null) {
          const v = hwPending; hwPending = null;
          try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: v }] }); } catch {}
        }
        setZoom.busy = false;
      })();
    }
  }
  video.style.transform = digital > 1.001 ? `scale(${digital})` : '';
  centerZoomOnBox();
  zoomEl.max = String(maxZoom());
  zoomEl.value = String(zoomLevel);
  zoomVal.textContent = zoomLevel.toFixed(1) + '×';
  state.zoom = zoomLevel;
  history = []; // old readings were taken at a different framing
}

zoomEl.addEventListener('input', () => setZoom(+zoomEl.value));
zoomEl.addEventListener('change', saveState);

// Pinch to zoom anywhere on the camera view.
let pinch = null;
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
scanner.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2 && !e.target.closest('.zoom')) pinch = { d: dist(e.touches), z: zoomLevel };
}, { passive: true });
scanner.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2 || frozen) return;
  e.preventDefault();
  setZoom(pinch.z * dist(e.touches) / pinch.d);
}, { passive: false });
scanner.addEventListener('touchend', (e) => {
  if (pinch && e.touches.length < 2) { pinch = null; saveState(); }
});
// iOS Safari: stop the page itself from zooming.
for (const ev of ['gesturestart', 'gesturechange']) scanner.addEventListener(ev, (e) => e.preventDefault());

// Crop the reticle area from the video frame (accounting for object-fit: cover).
function grabReticle() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return false;
  const vr = video.getBoundingClientRect();
  const rr = reticle.getBoundingClientRect();
  const scale = Math.max(vr.width / vw, vr.height / vh);
  const offX = (vr.width - vw * scale) / 2;
  const offY = (vr.height - vh * scale) / 2;
  const sx = (rr.left - vr.left - offX) / scale;
  const sy = (rr.top - vr.top - offY) / scale;
  const sw = rr.width / scale;
  const sh = rr.height / scale;
  if (textDetector) {
    // Native detector works best on the untouched image.
    const outW = Math.min(1000, sw);
    canvas.width = outW; canvas.height = Math.round(outW * sh / sw);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    cropArea = { top: 0, bottom: canvas.height };
  } else {
    binarize(video, sx, sy, sw, sh, 500);
  }
  return true;
}

// Prepare a frame for Tesseract: scale to a fixed width, adaptive (Bradley) threshold
// so uneven lighting / shadows on paper don't wash out digits, then add a white margin.
function binarize(src, sx, sy, sw, sh, W) {
  const { pad, H } = binarizeInto(canvas, src, sx, sy, sw, sh, W);
  cropArea = { top: pad, bottom: pad + H };
}

function binarizeInto(cv, src, sx, sy, sw, sh, W, lineLen) {
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const H = Math.max(1, Math.round(W * sh / sw));
  const pad = Math.round(Math.min(W, H) * 0.15) + 8;
  cv.width = W + pad * 2; cv.height = H + pad * 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(src, sx, sy, sw, sh, pad, pad, W, H);
  const img = ctx.getImageData(pad, pad, W, H), px = img.data, n = W * H;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) g[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
  const ii = new Float64Array((W + 1) * (H + 1)); // integral image
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) { row += g[y * W + x]; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; }
  }
  const half = Math.max(7, Math.round(Math.max(W, H) / 16));
  const on = new Uint8Array(n);
  let dark = 0;
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - half), y1 = Math.min(H, y + half + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - half), x1 = Math.min(W, x + half + 1);
      const sum = ii[y1 * (W + 1) + x1] - ii[y0 * (W + 1) + x1] - ii[y1 * (W + 1) + x0] + ii[y0 * (W + 1) + x0];
      const v = g[y * W + x] * (x1 - x0) * (y1 - y0) < sum * 0.85;
      on[y * W + x] = v; dark += v;
    }
  }
  const invert = dark > n / 2; // light text on a dark background
  if (invert) for (let i = 0; i < n; i++) on[i] ^= 1;
  const minLen = lineLen || Math.max(30, Math.round(Math.min(W, H) * 0.5));
  removeLines(on, W, H, minLen);
  removeLines(on, W, H, Math.max(12, Math.round(minLen / 2))); // thin scraps left where letters touched the line
  for (let i = 0; i < n; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = on[i] ? 0 : 255;
  ctx.putImageData(img, pad, pad);
  return { pad, H };
}

// Erase long, thin horizontal lines (menu-board rails, underlines, table borders). Text often sits right
// on them, and fused to a line the characters can't be read. A run counts as a line only if it is long
// and at least 8× longer than it is thick, so wide strokes of big digits (the bar of a 7) survive.
function removeLines(ink, W, H, minLen) {
  const kill = [];
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W;) {
      if (!ink[row + x]) { x++; continue; }
      const start = x;
      while (x < W && ink[row + x]) x++;
      const len = x - start;
      if (len < minLen) continue;
      const th = [];
      for (let k = 1; k <= 5; k++) {
        const cx = start + Math.floor((len * k) / 6);
        let t = 1;
        for (let yy = y - 1; yy >= 0 && ink[yy * W + cx]; yy--) t++;
        for (let yy = y + 1; yy < H && ink[yy * W + cx]; yy++) t++;
        th.push(t);
      }
      th.sort((a, b) => a - b);
      if (th[2] * 8 <= len) kill.push(row + start, len);
    }
  }
  for (let i = 0; i < kill.length; i += 2) ink.fill(0, kill[i], kill[i] + kill[i + 1]);
}

let cropArea = { top: 0, bottom: 0 }; // where the camera image sits inside the OCR canvas

// Returns the text lines found in the box, with their vertical extent.
async function readLines() {
  if (textDetector) {
    const blocks = await textDetector.detect(canvas);
    return blocks.map((b) => ({ text: b.rawValue, y0: b.boundingBox.y, y1: b.boundingBox.y + b.boundingBox.height }));
  }
  const data = await recognize(canvas, 'live');
  return (data.lines || []).map((l) => ({ text: l.text, y0: l.bbox.y0, y1: l.bbox.y1 }));
}

// Won prices are always multiples of 10 (no smaller coins). A stray last digit like the 8 in
// "3008" is almost always a misread 원 — drop it.
function fixForCurrency(value, code) {
  if (code === 'KRW' && Number.isInteger(value) && value >= 100 && value % 10 !== 0) return Math.floor(value / 10);
  // Korean menus often list prices in thousands ("5.9" = ₩5,900); nothing costs under ₩100.
  if (code === 'KRW' && value < 100) return Math.round(value * 1000);
  return value;
}

// Pick the price from the box: prefer lines that aren't cut off by the box's top/bottom edge
// (a half-visible neighbouring price is a common misread), then the tallest text.
function pickPrice(lines) {
  let best = null;
  for (const l of lines) {
    const p = parsePrice(l.text);
    if (!p) continue;
    p.value = fixForCurrency(p.value, scanCode(p.detected));
    const cut = l.y0 <= cropArea.top + 1 || l.y1 >= cropArea.bottom - 1;
    const rank = (cut ? 0 : 1e6) + (l.y1 - l.y0) * 10 + p.score;
    if (!best || rank > best.rank) best = { ...p, rank };
  }
  return best;
}

// Pull the most price-like number from OCR text.
function parsePrice(text) {
  const t = text.replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0');
  const re = /(S\$|[$€£¥₩₪฿]|円|원|NIS|USD|EUR|GBP|SGD|THB|JPY|KRW|ILS)?\s*(\d{1,3}(?:[,.]\s?\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(円|원|₪|€|£|฿|บาท|NIS|USD|EUR|GBP|SGD|THB|JPY|KRW|ILS|yen|won|baht|euros?|pounds?)?/gi;
  let best = null;
  let m;
  while ((m = re.exec(t))) {
    const raw = m[2].replace(/\s+/g, '');
    const value = normalizeNumber(raw);
    if (!isFinite(value) || value <= 0) continue;
    const digits = raw.replace(/\D/g, '').length;
    const detected = symbolToCode(m[1] || m[3] || '');
    if (digits < 2 && !detected) continue; // stray "3", "7"… are almost always noise
    const score = digits + (detected ? 3 : 0);
    if (!best || score > best.score) best = { value, detected, score, raw };
  }
  return best;
}

function normalizeNumber(raw) {
  // "1,2008": a final digit group of 4 after 3-digit groups means a suffix like 원/円 was misread as a digit.
  if (/^\d{1,3}([,.]\d{3})*[,.]\d{4}$/.test(raw)) raw = raw.slice(0, -1);
  const lastSep = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  if (lastSep === -1) return parseFloat(raw);
  const after = raw.length - lastSep - 1;
  // "1,280" / "12.500" → thousands; "12.50" / "3,9" → decimals
  if (after === 3) return parseFloat(raw.replace(/[.,]/g, ''));
  const intPart = raw.slice(0, lastSep).replace(/[.,]/g, '');
  return parseFloat(intPart + '.' + raw.slice(lastSep + 1));
}

function symbolToCode(s) {
  s = s.toLowerCase();
  if (s === 's$' || s === 'sgd') return 'SGD';
  if (s === '฿' || s === 'บาท' || s === 'thb' || s === 'baht') return 'THB';
  if (s === '£' || s === 'gbp' || s === 'pound' || s === 'pounds') return 'GBP';
  if (s === '$') return LOCAL_CODE === 'SGD' ? 'SGD' : 'USD'; // a plain $ in Singapore is S$
  if (s === 'usd') return 'USD';
  if (s === '€' || s === 'eur' || s === 'euro' || s === 'euros') return 'EUR';
  if (s === '¥' || s === '円' || s === 'jpy' || s === 'yen') return 'JPY';
  if (s === '₩' || s === '원' || s === 'krw' || s === 'won') return 'KRW';
  if (s === '₪' || s === 'nis' || s === 'ils') return 'ILS';
  return null;
}

// Guess the local currency from the phone's time zone (it follows you when travelling).
const LOCAL_CODE = (() => {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
  if (tz === 'Asia/Seoul') return 'KRW';
  if (tz === 'Asia/Tokyo') return 'JPY';
  if (tz === 'Asia/Singapore') return 'SGD';
  if (tz === 'Asia/Bangkok') return 'THB';
  if (/^Europe\/(London|Jersey|Guernsey|Isle_of_Man|Belfast)$/.test(tz)) return 'GBP';
  if (tz === 'Asia/Jerusalem' || tz === 'Asia/Tel_Aviv') return 'ILS';
  if (/^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Juneau|Sitka|Nome|Yakutat|Metlakatla|Adak|Boise|Detroit|Menominee|Indiana\/.*|Kentucky\/.*|North_Dakota\/.*|Puerto_Rico)|Pacific\/Honolulu|US\/.*)$/.test(tz)) return 'USD';
  if (/^(Europe\/(Amsterdam|Andorra|Athens|Berlin|Bratislava|Brussels|Busingen|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Mariehamn|Monaco|Nicosia|Paris|Podgorica|Riga|Rome|San_Marino|Tallinn|Vatican|Vienna|Vilnius|Zagreb)|Atlantic\/(Azores|Madeira|Canary)|Africa\/Ceuta|Asia\/(Nicosia|Famagusta))$/.test(tz)) return 'EUR';
  return null;
})();

function scanCode(detected) {
  if (state.scanSrc !== 'auto') return state.scanSrc;
  return detected || LOCAL_CODE || state.lastScanSrc || 'JPY';
}

function showScan(amount, detected, raw) {
  const code = scanCode(detected);
  current = { amount, detected, code, raw };
  amountEl.textContent = fmt(amount, code, true) + ' ' + code;
  // In the US, what you actually pay is price + sales tax + tip: convert that.
  const us = usApplies(code);
  const pay = us ? usTotal(amount) : amount;
  scanUsEl.hidden = !us;
  if (us) renderScanUs(amount);
  const home = BY_CODE[state.home];
  homeEl.hidden = code === home.code && !us;
  homeEl.innerHTML = code === home.code
    ? `<small>${home.flag} You pay</small><b>${fmt(pay, code, true)}</b>`
    : `<small>${home.flag} ${home.code} · home${us ? ' · with tax &amp; tip' : ''}</small><b>≈ ${fmt(convert(pay, code, home.code), home.code, true)}</b>`;
  amount = pay;
  const others = CURRENCIES.filter((c) => c.code !== code && c.code !== home.code);
  // One row for up to 5 (tight from 5); 6 or more as rows of 3.
  convEl.style.gridTemplateColumns = `repeat(${others.length <= 5 ? others.length : 3}, minmax(0, 1fr))`;
  convEl.classList.toggle('tight', others.length === 5);
  convEl.innerHTML = others.map((c) =>
    `<div><small>${c.flag} ${c.code}</small><b>${fmt(convert(amount, code, c.code), c.code, true)}</b></div>`).join('');
  useBtn.disabled = false;
  if (raw !== undefined && raw < 100 && amount >= 1000) {
    statusEl.textContent = `Read “${raw}” — Korean menus list prices in thousands, so ₩${fmt(amount, 'KRW')}`;
  } else if (state.scanSrc === 'auto') {
    statusEl.textContent = detected ? `Detected ${BY_CODE[detected].name}`
      : code === LOCAL_CODE ? `${BY_CODE[code].name} (local currency) — tap above to change`
      : `Assuming ${BY_CODE[code].name} — tap above to change`;
  } else {
    statusEl.textContent = 'Reading live — hold steady';
  }
}

async function loop() {
  while (running) {
    if (!paused && grabReticle()) {
      try {
        const found = pickPrice(await withOcr(readLines));
        if (found) {
          // Vote over recent frames: OCR is noisy (e.g. ¥ misread as 4), the true price repeats.
          // Reads where the currency symbol was recognised are more trustworthy, so they count double.
          history.push(found);
          history = history.slice(-8);
          // A "¥" is often misread as a leading 4 or 7 ("41,670" for "¥1,670"): if the reading minus
          // that digit was also seen recently, count it as the shorter value.
          const seen = new Set(history.map((h) => h.value));
          const canon = (v) => { const t = String(v); const u = Number(t.slice(1)); return /^[47]/.test(t) && seen.has(u) ? u : v; };
          const score = new Map();
          for (const h of history) { const v = canon(h.value); score.set(v, (score.get(v) || 0) + (h.detected ? 2 : 1)); }
          let bestVal = null, bestS = 0;
          for (const [v, sc] of score) if (sc > bestS) { bestS = sc; bestVal = v; }
          const curS = current ? (score.get(current.amount) || 0) : 0;
          // Hysteresis: a new value must clearly beat the one on screen.
          const switchTo = !current ? bestS >= 3 : (bestVal !== current.amount && bestS >= 4 && bestS >= curS + 2);
          const det = (v) => (history.find((h) => h.value === v && h.detected) || {}).detected || null;
          if (switchTo) {
            showScan(bestVal, det(bestVal));
            reticle.classList.add('hit');
            setTimeout(() => reticle.classList.remove('hit'), 400);
          } else if (current && !current.detected && det(current.amount)) {
            showScan(current.amount, det(current.amount)); // upgrade "Assuming…" to "Detected…"
          }
        } else if (!current) {
          statusEl.textContent = 'Fit just the price inside the box';
        }
      } catch (e) { console.warn(e); }
    }
    await new Promise((r) => setTimeout(r, textDetector ? 150 : 250));
  }
}

document.getElementById('open-camera').addEventListener('click', openScanner);
document.getElementById('close-camera').addEventListener('click', closeScanner);
freezeBtn.addEventListener('click', () => { if (frozen) { unfreeze(); video.play().catch(() => {}); } else freeze(); });
useBtn.addEventListener('click', () => {
  if (!current) return;
  state.active = current.code;
  state.amount = current.amount;
  saveState();
  closeScanner();
  render();
});
torchBtn.addEventListener('click', async () => {
  const track = stream && stream.getVideoTracks()[0];
  if (!track) return;
  const on = !torchBtn.classList.contains('on');
  try { await track.applyConstraints({ advanced: [{ torch: on }] }); torchBtn.classList.toggle('on', on); } catch {}
});
// Stop the camera while the app is in the background; bring it back when the app returns.
let resumeCamera = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !scanner.hidden) { resumeCamera = !frozen; closeScanner(); }
  else if (!document.hidden && resumeCamera) { resumeCamera = false; openScanner(); }
});

// ---------- US sales tax & tip ----------
// US menu and shelf prices exclude sales tax, and restaurants expect a tip on top (on the pre-tax price).
const US_CITIES = [['NYC', 8.875], ['LA', 9.5], ['SF', 8.625], ['Chicago', 10.25], ['Las Vegas', 8.375], ['Miami', 7], ['Seattle', 10.35], ['Boston', 6.25]];
const US_TIPS = [0, 15, 18, 20, 22];
const usCard = document.getElementById('us-card');
const usOnEl = document.getElementById('us-on');
const usTaxEl = document.getElementById('us-tax');
const usTotalEl = document.getElementById('us-total');

function usOn() { return state.usOn === null ? LOCAL_CODE === 'USD' : state.usOn; }
function usApplies(code) { return code === 'USD' && usOn(); }
function usTotal(amount) { return amount * (1 + (+state.usTax || 0) / 100 + (+state.usTip || 0) / 100); }

function tipChips(container, onPick) {
  container.innerHTML = '';
  for (const t of US_TIPS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(+state.usTip === t));
    b.textContent = t ? t + '%' : 'No tip';
    b.addEventListener('click', () => { state.usTip = t; saveState(); onPick(); });
    container.appendChild(b);
  }
}

// The tax & tip line in the camera panel, with tip choices right there (handy at the table).
function renderScanUs(amount) {
  const tax = amount * (+state.usTax || 0) / 100, tip = amount * (+state.usTip || 0) / 100;
  scanUsEl.innerHTML = `<div class="scan-us-sum">+ ${state.usTax}% tax ${fmt(tax, 'USD', true)}` +
    `${tip ? ` + ${state.usTip}% tip ${fmt(tip, 'USD', true)}` : ''} = <b>${fmt(amount + tax + tip, 'USD', true)}</b></div>` +
    '<div class="us-chips small"></div>';
  tipChips(scanUsEl.lastElementChild, () => { if (current) showScan(current.amount, current.detected, current.raw); if (selectedMark) selectMark(selectedMark); renderUS(); });
}

function renderUS() {
  usCard.hidden = !(LOCAL_CODE === 'USD' || state.home === 'USD' || state.usOn); // in the US, US-based, or switched on
  usOnEl.checked = usOn();
  usCard.classList.toggle('off', !usOn());
  if (document.activeElement !== usTaxEl) usTaxEl.value = state.usTax;
  for (const b of document.querySelectorAll('#us-cities button')) b.classList.toggle('on', +b.dataset.rate === +state.usTax);
  tipChips(document.getElementById('us-tips'), renderUS);
  const usd = state.active === 'USD' ? state.amount : convert(state.amount || 0, state.active, 'USD');
  if (!usOn() || !usd) { usTotalEl.innerHTML = ''; return; }
  const tax = usd * state.usTax / 100, tip = usd * state.usTip / 100, total = usd + tax + tip;
  const home = state.home === 'USD' ? null : state.home;
  usTotalEl.innerHTML = `<span>Price ${fmt(usd, 'USD', true)}</span><span>+ tax ${fmt(tax, 'USD', true)}</span>` +
    (tip ? `<span>+ tip ${fmt(tip, 'USD', true)}</span>` : '') +
    `<b>= ${fmt(total, 'USD', true)}${home ? ` ≈ ${fmt(convert(total, 'USD', home), home, true)}` : ''}</b>`;
}

for (const [name, rate] of US_CITIES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.rate = rate;
  b.textContent = `${name} ${rate}%`;
  b.addEventListener('click', () => { state.usTax = rate; saveState(); renderUS(); });
  document.getElementById('us-cities').appendChild(b);
}
usOnEl.addEventListener('change', () => { state.usOn = usOnEl.checked; saveState(); renderUS(); });
usTaxEl.addEventListener('input', () => {
  const v = parseFloat(usTaxEl.value.replace(',', '.'));
  if (isFinite(v) && v >= 0 && v < 30) { state.usTax = v; saveState(); renderUS(); }
});
usTaxEl.addEventListener('blur', () => { usTaxEl.value = state.usTax; });

// ---------- Paste a price ----------
const pastedEl = document.getElementById('pasted');

function applyPrice(p) {
  const code = p.code || LOCAL_CODE || state.active;
  state.active = code;
  state.amount = fixForCurrency(p.value, code);
  saveState();
  render();
  inputs[code].closest('.row').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function showPasted(text) {
  const prices = findPricesInText(text || '');
  pastedEl.hidden = false;
  pastedEl.innerHTML = '';
  if (!prices.length) {
    pastedEl.innerHTML = '<div class="msg">No price found in the copied text.</div>';
    return false;
  }
  if (prices.length === 1) {
    applyPrice(prices[0]);
    const c = prices[0].code || LOCAL_CODE || state.active;
    pastedEl.innerHTML = `<div class="msg">Pasted “${escapeHtml(prices[0].raw)}” → ${fmt(fixForCurrency(prices[0].value, c), c, true)}</div>`;
    return true;
  }
  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.textContent = `${prices.length} prices found — tap one:`;
  pastedEl.appendChild(msg);
  for (const p of prices.slice(0, 12)) {
    const c = p.code || LOCAL_CODE || state.active;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `${fmt(fixForCurrency(p.value, c), c, true)}<small>${escapeHtml(p.raw)}</small>`;
    b.addEventListener('click', () => {
      applyPrice(p);
      for (const x of pastedEl.querySelectorAll('button')) x.style.borderColor = '';
      b.style.borderColor = 'var(--accent)';
    });
    pastedEl.appendChild(b);
  }
  return true;
}

function escapeHtml(t) { return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

document.getElementById('paste').addEventListener('click', async () => {
  try {
    showPasted(await navigator.clipboard.readText());
  } catch {
    pastedEl.hidden = false;
    pastedEl.innerHTML = '<div class="msg">Couldn’t read the clipboard here — tap a currency box and paste into it instead.</div>';
  }
});

// Pasting into any currency box: if the text holds a price (円, 원, kanji numbers…), use it.
for (const c of CURRENCIES) {
  inputs[c.code].addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (/^\s*[\d.,]+\s*$/.test(text)) return; // a plain number: normal paste into this box
    if (findPricesInText(text).length) {
      e.preventDefault();
      inputs[c.code].blur();
      showPasted(text);
    }
  });
}

// ---------- Boot ----------
applyHome();
render();

// Camera first: the app opens straight into live price reading (setting on the main screen).
const cameraFirstEl = document.getElementById('camera-first');
cameraFirstEl.checked = state.cameraFirst;
cameraFirstEl.addEventListener('change', () => { state.cameraFirst = cameraFirstEl.checked; saveState(); });
const canCamera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

// First launch: ask for the home currency, then go straight to the camera.
function showWelcome() {
  const welcome = document.getElementById('welcome');
  const list = document.getElementById('welcome-list');
  const suggested = guessHome();
  list.innerHTML = '';
  for (const c of [...CURRENCIES].sort((a, b) => (b.code === suggested) - (a.code === suggested))) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'welcome-cur' + (c.code === suggested ? ' suggested' : '');
    b.innerHTML = `<span class="flag">${c.flag}</span><span><b>${c.code}</b> <small>${c.name}</small></span>` +
      (c.code === suggested ? '<em>Suggested</em>' : '');
    b.addEventListener('click', () => {
      state.home = c.code;
      state.onboarded = true;
      saveState();
      applyHome();
      render();
      welcome.hidden = true;
      if (state.cameraFirst && canCamera) openScanner(); // from the tap, so the camera prompt follows naturally
    });
    list.appendChild(b);
  }
  welcome.hidden = false;
}

// (after the rest of this file has run — the scanner code below must be ready)
setTimeout(() => {
  if (!state.onboarded) showWelcome();
  else if (state.cameraFirst && canCamera) openScanner();
}, 0);
showRatesTime();
updateRates();

// ---------- Landscape support ----------
// Phone held sideways: the results panel sits on the right (see style.css), the camera on the left.
const landscapeMQ = matchMedia('(orientation: landscape) and (max-height: 620px)');
function isLandscape() { return landscapeMQ.matches; }
function layoutKey() { return `${innerWidth}x${innerHeight}`; }
let frozenLayout = '';

// Zoom around the scan box, wherever the layout puts it.
function centerZoomOnBox() {
  const sr = scanner.getBoundingClientRect(), rr = reticle.getBoundingClientRect();
  if (!sr.width || !rr.width) return;
  video.style.transformOrigin = `${rr.left - sr.left + rr.width / 2}px ${rr.top - sr.top + rr.height / 2}px`;
}

function onLayoutChange() {
  if (scanner.hidden) return;
  // A frozen frame no longer lines up with the screen after rotating: go back to live.
  if (frozen && frozenLayout !== layoutKey()) { unfreeze(); video.play().catch(() => {}); }
  history = [];
  centerZoomOnBox();
}
addEventListener('resize', onLayoutChange);
landscapeMQ.addEventListener ? landscapeMQ.addEventListener('change', onLayoutChange) : landscapeMQ.addListener(onLayoutChange);

// ---------- Freeze frame: find every price in a still ----------
// The frame lives only in memory (a canvas); nothing is saved or uploaded. All reading is on-device.
const still = document.getElementById('still');
const marksEl = document.getElementById('marks');
const progressEl = document.getElementById('scan-progress');
const resultEl = document.getElementById('scan-result');
let frozen = false;
let freezeId = 0;
let selectedMark = null;

function unfreeze() {
  frozen = false; freezeId++; paused = false; selectedMark = null;
  scanner.classList.remove('frozen');
  still.hidden = true; marksEl.hidden = true; marksEl.innerHTML = ''; progressEl.hidden = true;
  still.style.width = marksEl.style.width = '';
  freezeBtn.textContent = 'Freeze & find prices';
  current = null; history = [];
  amountEl.textContent = ''; convEl.innerHTML = ''; homeEl.hidden = true; useBtn.disabled = true;
  if (running) statusEl.textContent = 'Fit just the price inside the box';
}

async function freeze() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !ocrWorker && !textDetector) return;
  frozen = true; paused = true;
  const id = ++freezeId;
  // Capture what's on screen outside the results panel (below it in portrait, beside it in landscape) —
  // prices under the panel couldn't be tapped anyway.
  const vr = video.getBoundingClientRect();
  const sr = scanner.getBoundingClientRect();
  const rr = resultEl.getBoundingClientRect();
  const side = isLandscape();
  const visW = side ? rr.left - sr.left : sr.width;
  const visH = side ? sr.height : rr.top - sr.top;
  const scale = Math.max(vr.width / vw, vr.height / vh);
  const offX = (vr.width - vw * scale) / 2, offY = (vr.height - vh * scale) / 2;
  const sx = (sr.left - vr.left - offX) / scale, sy = (sr.top - vr.top - offY) / scale;
  const sw = visW / scale, sh = visH / scale;
  const k = Math.min(1, 3000 / Math.max(sw, sh)); // keep the camera's detail (small text), bounded work
  still.width = Math.round(sw * k); still.height = Math.round(sh * k);
  still.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, still.width, still.height);
  video.pause();
  still.style.height = marksEl.style.height = visH + 'px';
  still.style.width = marksEl.style.width = visW + 'px';
  frozenLayout = layoutKey();
  still.hidden = false; marksEl.hidden = false; marksEl.innerHTML = '';
  scanner.classList.add('frozen');
  freezeBtn.textContent = 'Back to live';
  current = null; selectedMark = null;
  amountEl.textContent = ''; convEl.innerHTML = ''; homeEl.hidden = true; useBtn.disabled = true;
  statusEl.textContent = 'Finding prices…';
  progressEl.hidden = false; setProgress(0.05);

  let n = 0;
  const found = await withOcr(() => findPrices(still, (p) => {
    if (id !== freezeId) return;
    n++;
    addMark(p);
    statusEl.textContent = `Finding prices… ${n} found — tap one to convert`;
  }, (f) => id === freezeId && setProgress(f), () => id !== freezeId)).catch((e) => { console.warn(e); return []; });
  if (id !== freezeId) return;
  progressEl.hidden = true;
  for (const m of [...marksEl.children]) if (m.price && m.price.drop) { if (m === selectedMark) selectedMark = null; m.remove(); }
  found.splice(0, found.length, ...found.filter((r) => !r.drop));
  if (!selectedMark) {
    statusEl.textContent = found.length
      ? `${found.length} price${found.length > 1 ? 's' : ''} found — tap one to convert`
      : 'No prices found. Move closer or zoom in, then freeze again.';
  }
}

function setProgress(f) { progressEl.firstElementChild.style.width = Math.round(f * 100) + '%'; }

// Two passes: (1) sparse-text scan of the whole frame to locate anything containing digits,
// (2) re-read each spot at a good size with digit-only settings, keeping clean price readings.
async function findPrices(img, onFound, onProgress, cancelled) {
  const results = [];
  const accept = (value, detected, box, why) => {
    // Skip duplicates (same spot read twice).
    if (results.some((r) => Math.abs(r.box.x - box.x) < box.h && Math.abs(r.box.y - box.y) < box.h / 2)) return;
    const r = { value, detected, box, why };
    results.push(r); onFound(r);
  };
  if (textDetector) {
    const blocks = await textDetector.detect(img);
    for (const b of blocks) {
      const p = parsePrice(b.rawValue);
      if (p) accept(p.value, p.detected, { x: b.boundingBox.x, y: b.boundingBox.y, w: b.boundingBox.width, h: b.boundingBox.height });
    }
    return results;
  }
  const W = window.PASS1_W ? Math.min(window.PASS1_W, img.width * 2) : Math.min(1200, img.width); // PASS1_W: test hook
  const pass = document.createElement('canvas');
  const { pad } = binarizeInto(pass, img, 0, 0, img.width, img.height, W, Math.round(W / 20));
  const f = img.width / W;
  // Pass 1 twice: automatic page layout finds prices in columns/blocks (e.g. Japanese menus), sparse mode
  // finds scattered ones. Merge what both see.
  const words = [];
  for (const mode of ['layout', 'scan']) {
    const data = await recognize(pass, mode);
    if (cancelled()) return results;
    for (const w of data.words || []) {
      const t = w.text.trim();
      const box = { x: (w.bbox.x0 - pad) * f, y: (w.bbox.y0 - pad) * f, w: (w.bbox.x1 - w.bbox.x0) * f, h: (w.bbox.y1 - w.bbox.y0) * f };
      if (!t || box.h <= 6 || box.w <= 2) continue;
      if (words.some((o) => overlapRatio(o, box) > 0.5)) continue;
      const syms = (w.symbols || []).map((sy) => ({ t: sy.text, x0: (sy.bbox.x0 - pad) * f, x1: (sy.bbox.x1 - pad) * f }));
      words.push({ text: t, ...box, syms, conf: w.confidence });
    }
    onProgress(mode === 'layout' ? 0.2 : 0.35);
  }
  // Candidates: groups containing digits that are mostly digits (not a word like "LEVIZ74X").
  const cands = groupWords(words).filter((g) => {
    const digits = (g.text.match(/\d/g) || []).length, letters = (g.text.match(/\p{L}/gu) || []).length;
    return digits && digits / (digits + letters) > 0.5;
  });
  const crop = document.createElement('canvas');
  for (let i = 0; i < cands.length; i++) {
    if (cancelled()) return results;
    const c = cands[i];
    // Re-read just the number: neighbours like 税込 / 円 / ")" otherwise get read as extra digits.
    const run = digitRun(c);
    const x0 = run ? run.x0 - c.h * (run.prefix ? 1.1 : 0.5) : c.x - c.h * 0.6;
    const x1 = run ? run.x1 + c.h * 0.5 : c.x + c.w + c.h * 0.6;
    const my = c.h * 0.35;
    const sx = Math.max(0, x0), sy = Math.max(0, c.y - my);
    const sw = Math.min(img.width - sx, x1 - sx), sh = Math.min(img.height - sy, c.h + my * 2);
    if (sw < 4 || sh < 4) continue;
    binarizeInto(crop, img, sx, sy, sw, sh, Math.min(900, Math.max(60, Math.round(sw / sh * 64))));
    const d = await recognize(crop, 'word');
    const text = d.text.trim();
    if (window.DEBUG_OCR) console.log('cand', JSON.stringify(c.text), run ? JSON.stringify(run.text) : '-', '→', JSON.stringify(text), Math.round(d.confidence));
    const p = parsePrice(text);
    const runClean = run && /^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(run.text) && run.text.replace(/\D/g, '').length >= 2;
    const before = results.length;
    if (p) {
      // Keep it if both reads agree on the digits (one contains the other, or they share 3+ in a row),
      // or the focused re-read is clean and very confident.
      const d1 = (run ? run.text : c.text).replace(/\D/g, ''), d2 = String(p.raw).replace(/\D/g, '');
      const agree = digitsAgree(d1, d2);
      const clean = /^\+?\s*[$€£¥₩₪฿]?\s*\d[\d,.\s]*[$€£¥₩₪฿]?$/.test(text);
      // A suffix like 円 or ")" read as extra trailing digits ("858円)" → "85811") while the first pass
      // saw a non-digit there ("858F)"): trust the first pass's number.
      const p1 = parsePrice(c.text);
      if (p1) {
        const r1 = String(p1.raw).replace(/\D/g, '');
        const after = c.text.slice(c.text.indexOf(p1.raw) + p1.raw.length);
        // Only when what follows is letter-like junk (円 → "F", "PJ", "F1"), not a misread digit ("1,6/0").
        if (r1.length >= 2 && d2.length > r1.length && d2.startsWith(r1) && /^\s*\p{L}{1,2}[1)\]|}]?\s*$/u.test(after)) p.value = p1.value;
      }
      // The focused re-read gained or lost digits while the first pass saw a clean number ("825" → "$25",
      // "1,280" → "2428083"): trust the first pass.
      const r1d = run ? run.text.replace(/\D/g, '') : '';
      if (runClean && d2.length > r1d.length && r1d.length >= 2 && (d2.endsWith(r1d) || d2.startsWith(r1d))) {
        // The re-read has the first pass's digits plus extras at one end ("M 5.25" → "15.25", "858円" → "85811"):
        // drop the extras but keep the re-read's decimal point, which small text often loses in the first pass.
        const extra = d2.length - r1d.length;
        p.value = normalizeNumber(trimDigits(String(p.raw), d2.endsWith(r1d) ? extra : 0, d2.endsWith(r1d) ? 0 : extra));
      } else if (runClean && r1d.length >= 3 && text.replace(/\D/g, '').length > r1d.length &&
                 (text.replace(/\D/g, '').startsWith(r1d) || text.replace(/\D/g, '').endsWith(r1d))) {
        // The re-read split the number ("1,280" → "1 28003"): its digits still start/end with the first pass's.
        p.value = normalizeNumber(run.text);
      } else if (runClean && r1d.length !== d2.length && (/[.,]\d{1,2}$/.test(run.text) || c.conf >= d.confidence)) {
        // A first-pass number with decimals ("9.75") is well-formed — trust it over a re-read that lost digits;
        // otherwise ("32990" with 税込 read as digits vs "990") go with the more confident read.
        p.value = normalizeNumber(run.text);
      }
      const detected = p.detected || (run && run.prefix === '¥' ? 'JPY' : null) || (p1 && p1.detected) || null;
      if (agree || (clean && d.confidence >= 80)) accept(p.value, detected, { x: c.x, y: c.y, w: c.w, h: c.h }, `${c.text}|${run ? run.text : ''}→${text}(${Math.round(d.confidence)})`);
    }
    // The re-read failed but the first pass saw a clean number with good confidence: use that.
    if (results.length === before && runClean && c.conf >= 75) {
      accept(normalizeNumber(run.text), run.prefix === '¥' ? 'JPY' : null, { x: c.x, y: c.y, w: c.w, h: c.h }, `${c.text}|${run.text}(pass1 ${Math.round(c.conf)})`);
    }
    onProgress(0.35 + 0.65 * (i + 1) / cands.length);
  }
  restoreCents(results);
  return results;
}

// On a board where most prices have cents (5.25, 7.75…), a lone 3-digit number (525) is almost always a
// price whose tiny decimal point was lost. Only for currencies with cents; marks share these objects,
// so a tap afterwards uses the corrected value.
function restoreCents(results) {
  const code = (r) => scanCode(r.detected);
  const centy = results.filter((r) => !['KRW', 'JPY'].includes(code(r)));
  const withCents = centy.filter((r) => Math.round(r.value * 100) % 100 !== 0 && r.value < 100).length;
  if (withCents < 3 || withCents < centy.length / 2) return;
  for (const r of centy) {
    if (Number.isInteger(r.value) && r.value >= 100 && r.value <= 999) r.value = r.value / 100;
    // A bare 2-digit number here is a fragment of a cut-off price ("25" of "8.25"): don't offer it.
    else if (Number.isInteger(r.value) && r.value < 100) r.drop = true;
  }
}

// Drop `lead` digits from the start and `tail` digits from the end of a number string, keeping separators
// between the remaining digits ("15.25", 1, 0 → "5.25").
function trimDigits(raw, lead, tail) {
  let t = raw;
  while (lead > 0 && t) { if (/\d/.test(t[0])) lead--; t = t.slice(1); }
  while (tail > 0 && t) { if (/\d/.test(t[t.length - 1])) tail--; t = t.slice(0, -1); }
  return t.replace(/^[^\d]+|[^\d]+$/g, '');
}

// Two OCR reads of the same spot agree if one is the other with characters dropped ("160" vs "1670",
// a digit misread as "/"), or they share a run of 3+ digits ("3500" vs "5004").
function digitsAgree(a, b) {
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length < 2 || s.length * 2 < l.length) return false;
  let i = 0;
  for (const ch of l) if (ch === s[i]) i++;
  if (i === s.length) return true;
  for (let k = 0; k + 3 <= s.length; k++) if (l.includes(s.slice(k, k + 3))) return true;
  return false;
}

// Join words on the same line that sit close together ("¥1," + "670" on a widely spaced receipt).
function groupWords(words) {
  words = words.slice().sort((a, b) => a.x - b.x);
  const groups = [];
  // Join only things that can be part of a price: anything with a digit, or a short non-letter token ("¥", "+").
  const joinable = (t) => /\d/.test(t) || (t.length <= 3 && !/\p{L}/u.test(t));
  for (const w of words) {
    const g = groups.find((g) => {
      const last = g.last;
      const overlap = Math.min(last.y + last.h, w.y + w.h) - Math.max(last.y, w.y);
      const hRatio = Math.max(last.h, w.h) / Math.min(last.h, w.h);
      const gap = w.x - (last.x + last.w);
      return overlap > 0.5 * Math.min(last.h, w.h) && hRatio < 1.6 && gap < 0.9 * Math.max(last.h, w.h) && gap > -last.h &&
        joinable(last.text) && joinable(w.text);
    });
    if (g) {
      const x1 = Math.max(g.x + g.w, w.x + w.w), y1 = Math.max(g.y + g.h, w.y + w.h);
      g.x = Math.min(g.x, w.x); g.y = Math.min(g.y, w.y); g.w = x1 - g.x; g.h = y1 - g.y;
      g.text += w.text; g.syms = g.syms.concat(w.syms || []); g.conf = Math.min(g.conf, w.conf); g.last = w;
    } else groups.push({ ...w, syms: (w.syms || []).slice(), last: w });
  }
  return groups;
}

// The horizontal span of the main number inside a candidate (longest run of digits/separators, allowing one
// misread character inside, e.g. "1,6/0"), plus any currency sign right before it.
function digitRun(c) {
  const sy = c.syms.slice().sort((a, b) => a.x0 - b.x0);
  if (!sy.length) return null;
  let best = null;
  for (let i = 0; i < sy.length; i++) {
    if (!/\d/.test(sy[i].t)) continue;
    let j = i, slips = 0;
    while (j + 1 < sy.length) {
      const nt = sy[j + 1].t;
      if (/^[\d.,]$/.test(nt)) { j++; continue; }
      if (slips === 0 && j + 2 < sy.length && /\d/.test(sy[j + 2].t)) { slips++; j++; continue; }
      break;
    }
    const text = sy.slice(i, j + 1).map((x) => x.t).join('');
    const n = (text.match(/\d/g) || []).length;
    if (!best || n > best.n) best = { n, i, j, text };
    i = j;
  }
  if (!best) return null;
  const before = best.i > 0 ? sy[best.i - 1].t : '';
  // "#" and "\\" are how the English model often reads a ¥ — only assume that in Japan.
  const yenLike = before === '#' || before === '\\';
  const prefix = /^[¥$€£₩₪฿+]$/.test(before) ? before : yenLike && LOCAL_CODE === 'JPY' ? '¥' : yenLike ? '?' : '';
  return { text: best.text, x0: sy[best.i].x0, x1: sy[best.j].x1, prefix };
}

function overlapRatio(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h);
}

function addMark(p) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mark';
  const sx = 100 / still.width, sy = 100 / still.height;
  b.style.left = `calc(${(p.box.x * sx).toFixed(2)}% - 6px)`;
  b.style.top = `calc(${(p.box.y * sy).toFixed(2)}% - 6px)`;
  b.style.width = `calc(${(p.box.w * sx).toFixed(2)}% + 12px)`;
  b.style.height = `calc(${(p.box.h * sy).toFixed(2)}% + 12px)`;
  b.setAttribute('aria-label', 'Price ' + p.value);
  b.price = p;
  b.innerHTML = '<span></span>';
  b.addEventListener('click', () => selectMark(b));
  marksEl.appendChild(b);
}

function selectMark(b) {
  if (selectedMark && selectedMark !== b) {
    selectedMark.classList.remove('sel');
    selectedMark.firstElementChild.textContent = '';
  }
  selectedMark = b;
  b.classList.add('sel');
  const code = scanCode(b.price.detected);
  const value = fixForCurrency(b.price.value, code);
  showScan(value, b.price.detected, b.price.value);
  // Label the tapped price with its conversion into the "home" currency of the converter.
  const home = state.home !== code ? state.home : CURRENCIES.find((c) => c.code !== code).code;
  b.firstElementChild.textContent = '≈ ' + fmt(convert(usApplies(code) ? usTotal(value) : value, code, home), home, true);
}

// ---------- Install ----------
const installBox = document.getElementById('install');
const installBtn = document.getElementById('install-btn');
const installText = document.getElementById('install-text');
let deferredPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const dismissed = () => store.get('ryogae.installDismissed');

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (!isStandalone() && !dismissed()) { installBtn.hidden = false; installBox.hidden = false; }
});
installBtn.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice.catch(() => {});
  deferredPrompt = null;
  installBox.hidden = true;
});
window.addEventListener('appinstalled', () => { installBox.hidden = true; });
document.getElementById('install-close').addEventListener('click', () => {
  installBox.hidden = true;
  store.set('ryogae.installDismissed', true);
});
// iOS Safari has no install prompt — show instructions instead.
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isIOS && !isStandalone() && !dismissed()) {
  installText.textContent = 'Tap the Share button, then “Add to Home Screen”.';
  installBtn.hidden = true;
  installBox.hidden = false;
}

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    // Installed apps can stay open for days: look for a new version whenever it's brought back.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  // A new version took over: reload once so it's used right away (not mid-scan).
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    if (!running) location.reload();
  });
}
