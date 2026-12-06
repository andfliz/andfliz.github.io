// Marknadsdata: laddar market.json (från GitHub Action) eller genererar
// demodata om den saknas, samt hjälpfunktioner för kurs/valuta på datum.
import { computeAll } from "./indicators.js";

export async function loadMarket() {
  const universe = await (await fetch("data/universe.json", { cache: "no-cache" })).json();
  let market = null;
  try {
    const r = await fetch("data/market.json", { cache: "no-cache" });
    if (r.ok) market = await r.json();
  } catch { /* ingen data ännu */ }
  if (!market || !market.symbols || !Object.keys(market.symbols).length) {
    market = generateDemo(universe);
  }
  return prepare(market, universe);
}

function prepare(market, universe) {
  const meta = {};
  for (const s of universe.stocks) meta[s.symbol] = s;
  for (const [sym, s] of Object.entries(market.symbols)) {
    s.symbol = sym;
    if (meta[sym]) { s.name = s.name || meta[sym].name; s.sector = s.sector || meta[sym].sector; }
    s.ind = computeAll(s);
  }
  market.fxBySymbol = {};
  for (const f of universe.fx || []) market.fxBySymbol[f.currency] = f.symbol;
  market.stocks = Object.values(market.symbols).filter((s) => s.type === "stock");
  market.bench = market.symbols[market.benchmark || universe.benchmark.symbol];
  // Kalender: alla handelsdagar som förekommer (sorterad union)
  const days = new Set();
  for (const s of Object.values(market.symbols)) if (s.type !== "fx") s.t.forEach((d) => days.add(d));
  market.calendar = [...days].sort();
  market.lastDate = market.calendar[market.calendar.length - 1];
  return market;
}

// Index för sista handelsdag <= datum (binärsökning), −1 om före första.
export function idxOn(s, date) {
  const t = s.t;
  let lo = 0, hi = t.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function priceOn(market, sym, date) {
  const s = market.symbols[sym];
  if (!s) return null;
  const i = idxOn(s, date);
  return i < 0 ? null : s.c[i];
}

export function lastPrice(market, sym) {
  const s = market.symbols[sym];
  return s ? s.c[s.c.length - 1] : null;
}

export function fxOn(market, currency, date) {
  if (!currency || currency === "SEK") return 1;
  // Yahoo noterar vissa marknader i delvaluta
  if (currency === "GBp") return (fxOn(market, "GBP", date) ?? 0) / 100;
  const fxSym = market.fxBySymbol[currency];
  if (!fxSym || !market.symbols[fxSym]) return null;
  return date ? priceOn(market, fxSym, date) : lastPrice(market, fxSym);
}

// ---------- Demodata ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function businessDays(n) {
  const out = [];
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out.reverse();
}

function simulate(sym, days, opts) {
  const rnd = mulberry32(hash(sym));
  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const n = days.length;
  const vol = opts.vol ?? 0.18 + rnd() * 0.25;
  let drift = opts.drift ?? -0.1 + rnd() * 0.35;
  let price = opts.start ?? Math.round(40 + rnd() * 600);
  const o = [], h = [], l = [], c = [], v = [];
  const baseVol = opts.baseVolume ?? Math.round(2e5 + rnd() * 5e6);
  for (let i = 0; i < n; i++) {
    if (rnd() < 1 / 90) drift = -0.25 + rnd() * 0.6; // regimskifte → trender
    const dtv = 1 / 252;
    const r = (drift - 0.5 * vol * vol) * dtv + vol * Math.sqrt(dtv) * gauss();
    const open = price * (1 + (vol / 16) * 0.3 * gauss());
    price = price * Math.exp(r);
    const hi = Math.max(open, price) * (1 + Math.abs(gauss()) * vol / 40);
    const lo = Math.min(open, price) * (1 - Math.abs(gauss()) * vol / 40);
    o.push(open); h.push(hi); l.push(lo); c.push(price);
    v.push(Math.round(baseVol * Math.exp(0.4 * gauss()) * (1 + Math.abs(r) * 30)));
  }
  const rd = (x) => Math.round(x * 1000) / 1000;
  return { t: days, o: o.map(rd), h: h.map(rd), l: l.map(rd), c: c.map(rd), v };
}

export function generateDemo(universe) {
  const days = businessDays(504);
  const symbols = {};
  const b = universe.benchmark;
  symbols[b.symbol] = { name: b.name, type: "index", currency: "SEK", ...simulate(b.symbol, days, { start: 2400, vol: 0.16, drift: 0.08, baseVolume: 0 }) };
  const fxStart = { USD: 10.4, EUR: 11.3, DKK: 1.52, GBP: 13.2 };
  for (const f of universe.fx || []) {
    symbols[f.symbol] = { name: f.symbol, type: "fx", currency: "SEK", ...simulate(f.symbol, days, { start: fxStart[f.currency] ?? 1, vol: 0.07, drift: 0, baseVolume: 0 }) };
  }
  for (const s of universe.stocks) {
    symbols[s.symbol] = { name: s.name, type: "stock", sector: s.sector, currency: s.currency || "SEK", news: [], ...simulate(s.symbol, days, {}) };
  }
  return { generated: new Date().toISOString(), source: "Simulerade demokurser", demo: true, benchmark: b.symbol, symbols };
}
