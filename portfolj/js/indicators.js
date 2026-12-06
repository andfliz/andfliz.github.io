// Tekniska indikatorer. Alla funktioner är kausala: värdet på index i
// använder bara data t.o.m. i, så de kan användas direkt i backtester.
// Saknade värden returneras som null.

export function sma(x, n) {
  const out = new Array(x.length).fill(null);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= n) sum -= x[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(x, n) {
  const out = new Array(x.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  let start = x.findIndex((v) => v != null);
  if (start < 0) return out;
  let sum = 0;
  for (let i = start; i < x.length; i++) {
    const v = x[i];
    if (i < start + n - 1) { sum += v; continue; }
    if (i === start + n - 1) { sum += v; prev = sum / n; out[i] = prev; continue; }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// Wilders utjämning (RSI, ATR, ADX)
function wilder(x, n, start = 0) {
  const out = new Array(x.length).fill(null);
  let sum = 0, prev = null;
  for (let i = start; i < x.length; i++) {
    if (i < start + n - 1) { sum += x[i]; continue; }
    if (i === start + n - 1) { sum += x[i]; prev = sum / n; out[i] = prev; continue; }
    prev = (prev * (n - 1) + x[i]) / n;
    out[i] = prev;
  }
  return out;
}

export function rsi(c, n = 14) {
  const gains = [0], losses = [0];
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const ag = wilder(gains, n, 1), al = wilder(losses, n, 1);
  return c.map((_, i) => {
    if (ag[i] == null) return null;
    if (al[i] === 0) return 100;
    return 100 - 100 / (1 + ag[i] / al[i]);
  });
}

export function macd(c, fast = 12, slow = 26, signal = 9) {
  const ef = ema(c, fast), es = ema(c, slow);
  const line = c.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const sig = ema(line, signal);
  const hist = line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null));
  return { line, signal: sig, hist };
}

export function bollinger(c, n = 20, k = 2) {
  const mid = sma(c, n);
  const upper = [], lower = [];
  for (let i = 0; i < c.length; i++) {
    if (mid[i] == null) { upper.push(null); lower.push(null); continue; }
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (c[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    upper.push(mid[i] + k * sd);
    lower.push(mid[i] - k * sd);
  }
  return { mid, upper, lower };
}

export function trueRange(h, l, c) {
  return c.map((_, i) => (i === 0 ? h[0] - l[0] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
}

export function atr(h, l, c, n = 14) {
  return wilder(trueRange(h, l, c), n);
}

export function stochastic(h, l, c, n = 14, d = 3) {
  const k = c.map((v, i) => {
    if (i < n - 1) return null;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, h[j]); ll = Math.min(ll, l[j]); }
    return hh === ll ? 50 : ((v - ll) / (hh - ll)) * 100;
  });
  const kk = k.map((v) => v ?? 0);
  const ds = sma(kk, d).map((v, i) => (i < n - 1 + d - 1 ? null : v));
  return { k, d: ds };
}

export function adx(h, l, c, n = 14) {
  const pdm = [0], ndm = [0];
  for (let i = 1; i < c.length; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    pdm.push(up > dn && up > 0 ? up : 0);
    ndm.push(dn > up && dn > 0 ? dn : 0);
  }
  const tr = trueRange(h, l, c);
  const atrS = wilder(tr, n, 1), pS = wilder(pdm, n, 1), nS = wilder(ndm, n, 1);
  const pdi = c.map((_, i) => (atrS[i] ? (100 * pS[i]) / atrS[i] : null));
  const ndi = c.map((_, i) => (atrS[i] ? (100 * nS[i]) / atrS[i] : null));
  const dx = c.map((_, i) => (pdi[i] == null ? null : pdi[i] + ndi[i] === 0 ? 0 : (100 * Math.abs(pdi[i] - ndi[i])) / (pdi[i] + ndi[i])));
  const first = dx.findIndex((v) => v != null);
  const adxv = first < 0 ? dx.map(() => null) : wilder(dx.map((v) => v ?? 0), n, first);
  return { adx: adxv, pdi, ndi };
}

export function obv(c, v) {
  const out = [0];
  for (let i = 1; i < c.length; i++) out.push(out[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0));
  return out;
}

// Rullande årsvolatilitet av logavkastningar
export function volatility(c, n = 60) {
  const r = c.map((v, i) => (i === 0 ? 0 : Math.log(v / c[i - 1])));
  return c.map((_, i) => {
    if (i < n) return null;
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += r[j];
    m /= n;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (r[j] - m) ** 2;
    return Math.sqrt(s / (n - 1)) * Math.sqrt(252);
  });
}

export function ret(c, i, n) {
  return i - n >= 0 && c[i - n] ? c[i] / c[i - n] - 1 : null;
}

export function maxDrawdown(values) {
  let peak = -Infinity, mdd = 0;
  for (const v of values) {
    if (v == null) continue;
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v / peak - 1);
  }
  return mdd;
}

export function dailyReturns(values) {
  const out = [];
  for (let i = 1; i < values.length; i++) if (values[i - 1]) out.push(values[i] / values[i - 1] - 1);
  return out;
}

export function beta(assetRet, benchRet) {
  const n = Math.min(assetRet.length, benchRet.length);
  if (n < 20) return null;
  const a = assetRet.slice(-n), b = benchRet.slice(-n);
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let cov = 0, vb = 0;
  for (let i = 0; i < n; i++) { cov += (a[i] - ma) * (b[i] - mb); vb += (b[i] - mb) ** 2; }
  return vb ? cov / vb : null;
}

// Stöd- och motståndsnivåer från pivotpunkter de senaste `lookback` dagarna,
// sammanslagna till kluster inom `tol` (andel av priset).
export function supportResistance(h, l, c, lookback = 120, w = 5, tol = 0.015) {
  const end = c.length - 1, start = Math.max(w, end - lookback);
  const pivots = [];
  for (let i = start; i <= end - w; i++) {
    let isH = true, isL = true;
    for (let j = i - w; j <= i + w; j++) {
      if (h[j] > h[i]) isH = false;
      if (l[j] < l[i]) isL = false;
    }
    if (isH) pivots.push(h[i]);
    if (isL) pivots.push(l[i]);
  }
  pivots.sort((a, b) => a - b);
  const clusters = [];
  for (const p of pivots) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(p / last.level - 1) < tol) {
      last.sum += p; last.n++; last.level = last.sum / last.n;
    } else clusters.push({ level: p, sum: p, n: 1 });
  }
  const price = c[end];
  const support = clusters.filter((x) => x.level < price).sort((a, b) => b.level - a.level).slice(0, 3);
  const resistance = clusters.filter((x) => x.level >= price).sort((a, b) => a.level - b.level).slice(0, 3);
  return { support: support.map((x) => ({ level: x.level, touches: x.n })), resistance: resistance.map((x) => ({ level: x.level, touches: x.n })) };
}

// Beräknar alla indikatorer för en symbol en gång.
export function computeAll(s) {
  const { h, l, c, v } = s;
  const out = {
    sma20: sma(c, 20), sma50: sma(c, 50), sma200: sma(c, 200),
    ema12: ema(c, 12), ema26: ema(c, 26),
    rsi: rsi(c), macd: macd(c), bb: bollinger(c), atr: atr(h, l, c),
    stoch: stochastic(h, l, c), adx: adx(h, l, c), obv: obv(c, v),
    vol60: volatility(c, 60), vol20avg: sma(v, 20),
  };
  return out;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Sammanvägd teknisk poäng i intervallet −100…100 på index i.
export function scoreAt(s, ind, i) {
  const c = s.c;
  if (i < 60 || c[i] == null) return null;
  const parts = {};
  const sma50 = ind.sma50[i], sma200 = ind.sma200[i];
  // Trend
  let trend = 0, tw = 0;
  if (sma50 != null) { trend += (c[i] > sma50 ? 1 : -1) * 0.35; tw += 0.35; }
  if (sma200 != null) { trend += (c[i] > sma200 ? 1 : -1) * 0.4; tw += 0.4; }
  if (sma50 != null && sma200 != null) { trend += (sma50 > sma200 ? 1 : -1) * 0.25; tw += 0.25; }
  parts.trend = tw ? trend / tw : 0;
  // Momentum (3 mån, 6 mån, 12-1 mån)
  const r3 = ret(c, i, 63), r6 = ret(c, i, 126);
  const r12 = i >= 252 ? c[i - 21] / c[i - 252] - 1 : null;
  const rs = [r3, r6, r12].filter((x) => x != null);
  parts.momentum = rs.length ? clamp(rs.reduce((a, b) => a + b, 0) / rs.length / 0.25, -1, 1) : 0;
  // MACD
  const hist = ind.macd.hist[i], hp = ind.macd.hist[i - 1];
  parts.macd = hist == null || hp == null ? 0 : hist > 0 ? (hist > hp ? 1 : 0.4) : hist < hp ? -1 : -0.4;
  // RSI
  const r = ind.rsi[i];
  parts.rsi = r == null ? 0 : r > 80 ? -1 : r > 70 ? -0.4 : r >= 50 ? 0.5 : r >= 30 ? -0.3 : 0.3;
  const total = 0.35 * parts.trend + 0.35 * parts.momentum + 0.15 * parts.macd + 0.15 * parts.rsi;
  return { score: Math.round(total * 100), parts };
}

export function signalLabel(score) {
  if (score == null) return { text: "–", cls: "" };
  if (score >= 40) return { text: "Starkt köp", cls: "good" };
  if (score >= 15) return { text: "Köp", cls: "good" };
  if (score > -15) return { text: "Neutral", cls: "neutral" };
  if (score > -40) return { text: "Sälj", cls: "serious" };
  return { text: "Starkt sälj", cls: "critical" };
}

// Händelser (korsningar, nya toppar m.m.) de senaste `days` handelsdagarna.
export function detectEvents(s, ind, days = 10) {
  const c = s.c, n = c.length, ev = [];
  const add = (i, type, text, tone) => ev.push({ i, date: s.t[i], type, text, tone });
  for (let i = Math.max(1, n - days); i < n; i++) {
    const a50 = ind.sma50, a200 = ind.sma200;
    if (a50[i] != null && a200[i] != null && a50[i - 1] != null && a200[i - 1] != null) {
      if (a50[i - 1] <= a200[i - 1] && a50[i] > a200[i]) add(i, "golden", "Golden cross (SMA50 över SMA200)", "good");
      if (a50[i - 1] >= a200[i - 1] && a50[i] < a200[i]) add(i, "death", "Death cross (SMA50 under SMA200)", "critical");
    }
    if (a200[i] != null && a200[i - 1] != null) {
      if (c[i - 1] <= a200[i - 1] && c[i] > a200[i]) add(i, "x200up", "Kursen bröt upp över SMA200", "good");
      if (c[i - 1] >= a200[i - 1] && c[i] < a200[i]) add(i, "x200dn", "Kursen föll under SMA200", "serious");
    }
    const r = ind.rsi[i], rp = ind.rsi[i - 1];
    if (r != null && rp != null) {
      if (rp >= 30 && r < 30) add(i, "rsi_os", `RSI översåld (${r.toFixed(0)})`, "warning");
      if (rp <= 70 && r > 70) add(i, "rsi_ob", `RSI överköpt (${r.toFixed(0)})`, "warning");
    }
    const m = ind.macd, ml = m.line[i], ms = m.signal[i], mlp = m.line[i - 1], msp = m.signal[i - 1];
    if (ml != null && ms != null && mlp != null && msp != null) {
      if (mlp <= msp && ml > ms) add(i, "macd_up", "MACD korsade upp över signallinjen", "good");
      if (mlp >= msp && ml < ms) add(i, "macd_dn", "MACD korsade ned under signallinjen", "serious");
    }
    if (i >= 252) {
      const prevHigh = Math.max(...s.h.slice(i - 252, i)), prevLow = Math.min(...s.l.slice(i - 252, i));
      if (c[i] > prevHigh) add(i, "high52", "Ny 52-veckorshögsta", "good");
      if (c[i] < prevLow) add(i, "low52", "Ny 52-veckorslägsta", "critical");
    }
    const va = ind.vol20avg[i - 1];
    if (va && s.v[i] > 2.5 * va) add(i, "volume", `Volymspik (${(s.v[i] / va).toFixed(1)}× snittet)`, "warning");
    const bb = ind.bb;
    if (bb.upper[i] != null && bb.lower[i] != null) {
      const width = (bb.upper[i] - bb.lower[i]) / bb.mid[i];
      const widths = [];
      for (let j = Math.max(20, i - 125); j < i; j++) if (bb.mid[j]) widths.push((bb.upper[j] - bb.lower[j]) / bb.mid[j]);
      if (widths.length > 60 && width <= Math.min(...widths) && i === n - 1) add(i, "squeeze", "Bollinger-squeeze (lägsta bandbredd på 6 mån) – utbrott kan vara nära", "warning");
    }
  }
  return ev.reverse();
}
