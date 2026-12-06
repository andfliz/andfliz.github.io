// Portföljens tillstånd (localStorage), innehav, värdehistorik,
// förvaltningsstrategi och backtest.
import { idxOn, priceOn, fxOn, lastPrice } from "./data.js";
import { scoreAt, maxDrawdown, dailyReturns } from "./indicators.js";

const KEY = "portfolj.v1";
export const START_CAPITAL = 3_000_000;

export const DEFAULT_SETTINGS = {
  maxPositions: 12,      // antal innehav i målportföljen
  maxWeight: 0.10,       // högsta vikt per aktie
  maxSectorWeight: 0.35, // högsta vikt per sektor
  cashBuffer: 0.05,      // kassareserv
  minScore: 20,          // lägsta tekniska poäng för köp
  holdScore: 0,          // under denna poäng säljs innehavet
  atrStop: 3,            // trailing stop = högsta stängning sedan köp − k × ATR(14)
  rebalanceBand: 0.02,   // handla bara om avvikelsen > 2 % av portföljen
  courtagePct: 0.00069,  // 0,069 %
  courtageMin: 1,        // kr
  trendFilter: true,     // köp bara över SMA200
};

export function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.transactions)) {
      s.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
      s.alerts ||= [];
      return s;
    }
  } catch { /* nytt tillstånd */ }
  return { startCapital: START_CAPITAL, transactions: [], alerts: [], settings: { ...DEFAULT_SETTINGS }, created: new Date().toISOString() };
}

export function saveState(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function fee(state, amountSEK) {
  return Math.max(state.settings.courtageMin, amountSEK * state.settings.courtagePct);
}

function sortedTx(state) {
  return [...state.transactions].sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
}

// Tillämpar transaktioner t.o.m. datum (eller alla) → kassa och positioner.
export function positionsAt(state, date = null) {
  let cash = state.startCapital;
  const pos = {};
  let realized = 0, fees = 0;
  for (const tx of sortedTx(state)) {
    if (date && tx.date > date) break;
    if (tx.type === "cash") { cash += tx.amount; continue; }
    const p = (pos[tx.symbol] ||= { symbol: tx.symbol, qty: 0, cost: 0, realized: 0, firstDate: tx.date });
    const gross = tx.qty * tx.price * tx.fx;
    fees += tx.fee;
    if (tx.type === "buy") {
      if (p.qty === 0) p.firstDate = tx.date;
      p.qty += tx.qty; p.cost += gross + tx.fee; cash -= gross + tx.fee;
    } else if (tx.type === "sell") {
      const avg = p.qty ? p.cost / p.qty : 0;
      const q = Math.min(tx.qty, p.qty);
      const pl = gross - tx.fee - avg * q;
      p.realized += pl; realized += pl;
      p.cost -= avg * q; p.qty -= q; cash += gross - tx.fee;
    }
  }
  for (const k of Object.keys(pos)) if (pos[k].qty <= 0 && !pos[k].realized) delete pos[k];
  return { cash, pos, realized, fees };
}

export function holdings(state, market) {
  const { cash, pos, realized, fees } = positionsAt(state);
  const rows = [];
  let invested = 0;
  for (const p of Object.values(pos)) {
    if (p.qty <= 0) continue;
    const s = market.symbols[p.symbol];
    const price = lastPrice(market, p.symbol);
    const fx = fxOn(market, s?.currency) ?? 1;
    const value = price != null ? p.qty * price * fx : 0;
    invested += value;
    const n = s ? s.c.length - 1 : -1;
    const prevValue = s && p.firstDate >= s.t[n] ? p.cost : s && n > 0 ? p.qty * s.c[n - 1] * (fxOn(market, s.currency, s.t[n - 1]) ?? fx) : value;
    rows.push({
      ...p, name: s?.name ?? p.symbol, sector: s?.sector ?? "–", currency: s?.currency ?? "SEK",
      price, fx, value, avgPrice: p.cost / p.qty, unrealized: value - p.cost,
      unrealizedPct: p.cost ? value / p.cost - 1 : 0, dayChange: value - prevValue,
      stop: s ? trailingStop(s, p.firstDate, state.settings.atrStop) : null,
      score: s ? scoreAt(s, s.ind, n)?.score : null,
    });
  }
  const total = cash + invested;
  rows.forEach((r) => (r.weight = r.value / total));
  rows.sort((a, b) => b.value - a.value);
  return { rows, cash, invested, total, realized, fees };
}

export function trailingStop(s, sinceDate, k, i = s.c.length - 1) {
  const start = Math.max(0, idxOn(s, sinceDate));
  let hi = -Infinity;
  for (let j = start; j <= i; j++) hi = Math.max(hi, s.c[j]);
  const a = s.ind.atr[i];
  return a == null ? null : hi - k * a;
}

// Portföljvärde per handelsdag från första transaktionen.
export function valueHistory(state, market) {
  const txs = sortedTx(state);
  if (!txs.length) return null;
  const first = txs[0].date;
  const days = market.calendar.filter((d) => d >= first);
  if (!days.length || days[0] !== first) days.unshift(first);
  const bench = market.bench;
  const b0 = bench ? priceOn(market, bench.symbol, first) : null;
  const out = { dates: [], value: [], bench: [] };
  for (const d of days) {
    const { cash, pos } = positionsAt(state, d);
    let v = cash;
    for (const p of Object.values(pos)) {
      if (p.qty <= 0) continue;
      const s = market.symbols[p.symbol];
      const px = priceOn(market, p.symbol, d) ?? p.cost / p.qty;
      v += p.qty * px * (fxOn(market, s?.currency, d) ?? 1);
    }
    out.dates.push(d); out.value.push(v);
    const bp = bench ? priceOn(market, bench.symbol, d) : null;
    out.bench.push(b0 && bp ? (bp / b0) * state.startCapital : null);
  }
  return out;
}

// ---------- Strategi ----------
// Väljer målportfölj på index-datum `date`. `held` = {symbol: {firstDate}}.
export function targetPortfolio(market, settings, date, held = {}) {
  const cands = [];
  for (const s of market.stocks) {
    const i = idxOn(s, date);
    if (i < 200) continue;
    const sc = scoreAt(s, s.ind, i);
    if (!sc) continue;
    const c = s.c[i], sma200 = s.ind.sma200[i], vol = s.ind.vol60[i] ?? 0.3;
    const stop = held[s.symbol] ? trailingStop(s, held[s.symbol].firstDate, settings.atrStop, i) : null;
    const stopped = stop != null && c < stop;
    const above = !settings.trendFilter || (sma200 != null && c > sma200);
    cands.push({ symbol: s.symbol, sector: s.sector, score: sc.score, vol, above, stopped, held: !!held[s.symbol], fx: fxOn(market, s.currency, date) });
  }
  const keep = cands.filter((x) => x.held && !x.stopped && x.score >= settings.holdScore && x.above && x.fx);
  const fresh = cands.filter((x) => !x.held && x.score >= settings.minScore && x.above && x.fx).sort((a, b) => b.score - a.score);
  keep.sort((a, b) => b.score - a.score);
  const chosen = keep.slice(0, settings.maxPositions);
  for (const f of fresh) { if (chosen.length >= settings.maxPositions) break; chosen.push(f); }

  // Inverterad volatilitet, sedan tak per aktie och per sektor.
  const investable = 1 - settings.cashBuffer;
  let w = chosen.map((x) => 1 / Math.max(x.vol, 0.05));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  w = w.map((x) => (x / sum) * investable);
  for (let iter = 0; iter < 20; iter++) {
    let excess = 0;
    const free = [];
    w = w.map((x, k) => { if (x > settings.maxWeight) { excess += x - settings.maxWeight; return settings.maxWeight; } if (x < settings.maxWeight - 1e-9) free.push(k); return x; });
    const sectors = {};
    chosen.forEach((x, k) => (sectors[x.sector] = (sectors[x.sector] || 0) + w[k]));
    for (const [sec, tot] of Object.entries(sectors)) {
      if (tot > settings.maxSectorWeight) {
        const f = settings.maxSectorWeight / tot;
        chosen.forEach((x, k) => { if (x.sector === sec) { excess += w[k] * (1 - f); w[k] *= f; } });
      }
    }
    if (excess < 1e-6) break;
    const room = free.filter((k) => (sectors[chosen[k].sector] || 0) < settings.maxSectorWeight - 1e-6);
    const rs = room.reduce((a, k) => a + w[k], 0);
    if (!rs) break; // överskottet stannar i kassan
    room.forEach((k) => (w[k] += excess * (w[k] / rs)));
  }
  return { targets: chosen.map((x, k) => ({ ...x, weight: w[k] })), candidates: cands };
}

// Föreslagna order för att gå från nuvarande innehav till målportföljen.
export function proposeOrders(state, market) {
  const h = holdings(state, market);
  const held = {};
  h.rows.forEach((r) => (held[r.symbol] = { firstDate: r.firstDate }));
  const { targets, candidates } = targetPortfolio(market, state.settings, market.lastDate, held);
  const tmap = Object.fromEntries(targets.map((t) => [t.symbol, t]));
  const orders = [];
  const band = state.settings.rebalanceBand;
  for (const r of h.rows) {
    const t = tmap[r.symbol];
    const c = candidates.find((x) => x.symbol === r.symbol);
    const reason = !t ? (c?.stopped ? "Trailing stop utlöst" : !c?.above ? "Under SMA200" : (c?.score ?? 0) < state.settings.holdScore ? "Svag teknisk poäng" : "Utanför målportföljen") : null;
    const targetValue = t ? t.weight * h.total : 0;
    const diff = targetValue - r.value;
    if (!t || Math.abs(diff) > band * h.total) {
      const px = r.price * r.fx;
      const qty = !t ? r.qty : Math.floor(Math.abs(diff) / px);
      if (qty > 0) orders.push({ symbol: r.symbol, name: r.name, side: diff < 0 ? "sell" : "buy", qty: diff < 0 ? Math.min(qty, r.qty) : qty, price: r.price, currency: r.currency, fx: r.fx, valueSEK: qty * px, reason: reason || (diff < 0 ? "Minska mot målvikt" : "Öka mot målvikt"), score: c?.score });
    }
  }
  for (const t of targets) {
    if (held[t.symbol]) continue;
    const s = market.symbols[t.symbol];
    const price = lastPrice(market, t.symbol), fx = fxOn(market, s.currency) ?? 1;
    const qty = Math.floor((t.weight * h.total) / (price * fx));
    if (qty > 0) orders.push({ symbol: t.symbol, name: s.name, side: "buy", qty, price, currency: s.currency, fx, valueSEK: qty * price * fx, reason: "Ny position (stark trend/momentum)", score: t.score });
  }
  orders.sort((a, b) => (a.side === b.side ? b.valueSEK - a.valueSEK : a.side === "sell" ? -1 : 1));
  return { orders, targets, holdings: h };
}

export function addTrade(state, { date, symbol, type, qty, price, fx, feeSEK }) {
  const seq = (state.transactions.reduce((m, t) => Math.max(m, t.seq || 0), 0) || 0) + 1;
  const tx = { id: crypto.randomUUID?.() ?? String(Date.now() + Math.random()), seq, date, symbol, type, qty, price, fx, fee: feeSEK ?? fee(state, qty * price * fx) };
  state.transactions.push(tx);
  return tx;
}

// ---------- Backtest ----------
// Kör strategin med månatlig ombalansering över `days` handelsdagar.
export function backtest(market, settings, days = 252, capital = START_CAPITAL) {
  const cal = market.bench ? market.bench.t : market.calendar;
  const startIdx = Math.max(205, cal.length - days);
  if (startIdx >= cal.length - 5) return null;
  let cash = capital;
  const pos = {}; // symbol → {qty, firstDate}
  const feeOf = (x) => Math.max(settings.courtageMin, x * settings.courtagePct);
  const out = { dates: [], value: [], bench: [], trades: 0, fees: 0 };
  const b0 = market.bench ? market.bench.c[startIdx] : null;
  const valueAt = (d) => {
    let v = cash;
    for (const [sym, p] of Object.entries(pos)) {
      const s = market.symbols[sym];
      v += p.qty * priceOn(market, sym, d) * (fxOn(market, s.currency, d) ?? 1);
    }
    return v;
  };
  for (let k = startIdx; k < cal.length; k++) {
    const d = cal[k];
    const rebalance = (k - startIdx) % 21 === 0;
    // Dagliga trailing stops
    for (const [sym, p] of Object.entries(pos)) {
      const s = market.symbols[sym], i = idxOn(s, d);
      const stop = trailingStop(s, p.firstDate, settings.atrStop, i);
      if (stop != null && s.c[i] < stop) {
        const g = p.qty * s.c[i] * (fxOn(market, s.currency, d) ?? 1), f = feeOf(g);
        cash += g - f; out.fees += f; out.trades++;
        delete pos[sym];
      }
    }
    if (rebalance) {
      const total = valueAt(d);
      const { targets } = targetPortfolio(market, settings, d, pos);
      const tmap = Object.fromEntries(targets.map((t) => [t.symbol, t]));
      // sälj först
      for (const [sym, p] of Object.entries(pos)) {
        const s = market.symbols[sym], px = priceOn(market, sym, d) * (fxOn(market, s.currency, d) ?? 1);
        const tv = tmap[sym] ? tmap[sym].weight * total : 0;
        const cur = p.qty * px;
        if (!tmap[sym] || cur - tv > settings.rebalanceBand * total) {
          const q = tmap[sym] ? Math.floor((cur - tv) / px) : p.qty;
          if (q <= 0) continue;
          const g = q * px, f = feeOf(g);
          cash += g - f; out.fees += f; out.trades++;
          p.qty -= q;
          if (p.qty <= 0) delete pos[sym];
        }
      }
      for (const t of targets) {
        const s = market.symbols[t.symbol], px = priceOn(market, t.symbol, d) * (fxOn(market, s.currency, d) ?? 1);
        const cur = pos[t.symbol] ? pos[t.symbol].qty * px : 0;
        const diff = t.weight * total - cur;
        if (diff > settings.rebalanceBand * total || (!pos[t.symbol] && diff > 0)) {
          const q = Math.floor(Math.min(diff, cash * 0.999) / px);
          if (q <= 0) continue;
          const g = q * px, f = feeOf(g);
          cash -= g + f; out.fees += f; out.trades++;
          (pos[t.symbol] ||= { qty: 0, firstDate: d }).qty += q;
        }
      }
    }
    out.dates.push(d);
    out.value.push(valueAt(d));
    out.bench.push(b0 ? (market.bench.c[k] / b0) * capital : null);
  }
  out.stats = perfStats(out.value);
  out.benchStats = b0 ? perfStats(out.bench) : null;
  return out;
}

export function perfStats(values) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return null;
  const r = dailyReturns(v);
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, r.length - 1));
  const years = v.length / 252;
  const total = v[v.length - 1] / v[0] - 1;
  return {
    total,
    cagr: years > 0.2 ? (1 + total) ** (1 / years) - 1 : null,
    vol: sd * Math.sqrt(252),
    sharpe: sd ? ((mean * 252) - 0.02) / (sd * Math.sqrt(252)) : null,
    maxDD: maxDrawdown(v),
  };
}
