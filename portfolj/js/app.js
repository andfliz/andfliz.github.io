import { loadMarket, lastPrice, fxOn, priceOn } from "./data.js";
import { scoreAt, signalLabel, detectEvents, ret, supportResistance, beta, dailyReturns } from "./indicators.js";
import { Chart, fmtDate, sparkline, fmtAxis } from "./charts.js";
import {
  loadState, saveState, holdings, valueHistory, proposeOrders, addTrade, backtest,
  fee, DEFAULT_SETTINGS, START_CAPITAL,
} from "./portfolio.js";

// ---------- Hjälpfunktioner ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf0 = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kr = (v) => (v == null || !isFinite(v) ? "–" : nf0.format(Math.round(v)) + " kr");
const krS = (v) => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + nf0.format(Math.abs(Math.round(v))) + " kr");
const num = (v, d = 2) => (v == null || !isFinite(v) ? "–" : v.toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d }));
const px = (v) => (v == null ? "–" : Math.abs(v) >= 1000 ? nf2.format(v) : num(v, Math.abs(v) < 10 ? 3 : 2));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v * 100).toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %");
const pctU = (v, d = 1) => (v == null || !isFinite(v) ? "–" : (v * 100).toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %");
const cls = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const SIDE = { buy: "Köp", sell: "Sälj" };
const ICON = { good: "▲", critical: "▼", serious: "▼", warning: "!" };

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

function sigHtml(score) {
  const s = signalLabel(score);
  return `<span class="sig ${s.cls}">${s.text}<span class="n">${score ?? ""}</span></span>`;
}

// ---------- Tillstånd ----------
let market, state;
let charts = [];
let current = "overview";
let taSymbol = null, taRange = 126, taCandles = true;
const ui = { trendsSort: { key: "score", dir: -1 }, newsFilter: "held" };

function save() { saveState(state); renderHeader(); }

function destroyCharts() { charts.forEach((c) => c.destroy()); charts = []; }

function show(view, opts = {}) {
  current = view;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  destroyCharts();
  const main = $("#view");
  main.innerHTML = "";
  VIEWS[view](main, opts);
  if (opts.scroll !== false) window.scrollTo({ top: 0 });
  history.replaceState(null, "", "#" + view + (view === "analysis" && taSymbol ? "/" + encodeURIComponent(taSymbol) : ""));
}

function renderHeader() {
  const h = holdings(state, market);
  const st = $("#data-status");
  const gen = market.generated ? new Date(market.generated) : null;
  st.innerHTML = market.demo
    ? `<span class="badge demo">DEMO</span> Simulerade kurser – riktiga data hämtas av GitHub Action (se Inställningar)`
    : `Senaste handelsdag ${fmtDate(market.lastDate)} · uppdaterad ${gen ? gen.toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" }) : "–"} · ${esc(market.source || "")}`;
  const tot = h.total - state.startCapital;
  $("#top-total").innerHTML = `<div class="sub">Portföljvärde</div><div class="v">${kr(h.total)}</div><div class="sub ${cls(tot)}">${krS(tot)} (${pct(tot / state.startCapital)})</div>`;
}

// Nyckeltal för en aktie, cachas per render
function stockStats(s) {
  const n = s.c.length - 1, c = s.c;
  const sc = scoreAt(s, s.ind, n);
  const yStart = s.t.findIndex((d) => d >= market.lastDate.slice(0, 4) + "-01-01");
  return {
    s, n, price: c[n], score: sc?.score ?? null, parts: sc?.parts,
    d1: ret(c, n, 1), m1: ret(c, n, 21), m3: ret(c, n, 63), m6: ret(c, n, 126), y1: ret(c, n, 252),
    ytd: yStart > 0 ? c[n] / c[yStart - 1] - 1 : null,
    rsi: s.ind.rsi[n], adx: s.ind.adx.adx[n],
    above50: s.ind.sma50[n] != null ? c[n] > s.ind.sma50[n] : null,
    above200: s.ind.sma200[n] != null ? c[n] > s.ind.sma200[n] : null,
    vol: s.ind.vol60[n], atr: s.ind.atr[n],
    hi52: Math.max(...s.h.slice(-252)), lo52: Math.min(...s.l.slice(-252)),
  };
}

// ---------- Översikt ----------
function viewOverview(root) {
  const h = holdings(state, market);
  const tot = h.total - state.startCapital;
  const day = h.rows.reduce((a, r) => a + r.dayChange, 0);
  const stats = market.stocks.map(stockStats);
  const breadth200 = stats.filter((x) => x.above200).length / stats.filter((x) => x.above200 != null).length;
  const breadth50 = stats.filter((x) => x.above50).length / stats.filter((x) => x.above50 != null).length;
  const bench = market.bench ? stockStats(market.bench) : null;

  root.innerHTML = `
    <div class="tiles">
      <div class="tile"><div class="l">Totalt värde</div><div class="v">${kr(h.total)}</div><div class="d muted">Start ${kr(state.startCapital)}</div></div>
      <div class="tile"><div class="l">Avkastning totalt</div><div class="v ${cls(tot)}">${pct(tot / state.startCapital)}</div><div class="d ${cls(tot)}">${krS(tot)}</div></div>
      <div class="tile"><div class="l">Senaste dagen</div><div class="v ${cls(day)}">${krS(day)}</div><div class="d ${cls(day)}">${pct(day / (h.total - day || 1), 2)}</div></div>
      <div class="tile"><div class="l">Likvida medel</div><div class="v">${kr(h.cash)}</div><div class="d muted">${pctU(h.cash / h.total)} av portföljen</div></div>
      <div class="tile"><div class="l">Marknadsbredd</div><div class="v">${pctU(breadth200, 0)}</div><div class="d muted">över SMA200 · ${pctU(breadth50, 0)} över SMA50</div></div>
      ${bench ? `<div class="tile"><div class="l">${esc(market.bench.name)}</div><div class="v">${nf2.format(bench.price)}</div><div class="d"><span class="${cls(bench.d1)}">${pct(bench.d1, 2)} idag</span> · ${sigHtml(bench.score)}</div></div>` : ""}
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-head"><h2>Portföljens utveckling mot ${esc(market.bench?.name || "index")}</h2></div><div id="ov-chart"></div></div>
      <div class="card"><div class="card-head"><h2>Bevakning &amp; larm</h2></div><div id="ov-alerts"></div></div>
    </div>
    <div class="grid g2e" style="margin-top:14px">
      <div class="card"><div class="card-head"><h2>Fördelning per innehav</h2><span class="note">markering = målvikt</span></div><div id="ov-alloc" class="bars"></div></div>
      <div class="card"><div class="card-head"><h2>Fördelning per sektor</h2></div><div id="ov-sector" class="bars"></div></div>
    </div>`;

  // Värdeutveckling
  const vh = valueHistory(state, market);
  const chartEl = $("#ov-chart");
  if (!vh || vh.dates.length < 2) {
    chartEl.innerHTML = `<div class="empty">${h.rows.length ? "Historiken byggs upp efter hand som nya handelsdagar tillkommer." : "Portföljen har inga innehav ännu."}<br><br><button class="primary" id="go-manage">Skapa förvaltningsförslag</button> <button id="go-bt">Visa backtest av strategin</button></div>`;
    $("#go-manage", chartEl).onclick = () => show("manage");
    $("#go-bt", chartEl).onclick = () => show("manage", { runBacktest: true });
  } else {
    charts.push(new Chart(chartEl, {
      dates: vh.dates, height: 300,
      panels: [{ yFormat: fmtAxis, series: [
        { type: "area", name: "Portföljen", color: css("--series-1"), values: vh.value },
        { type: "line", name: market.bench?.name || "Index", color: css("--series-2"), values: vh.bench, width: 1.5 },
      ] }],
    }));
  }

  // Larm & händelser
  const items = [];
  for (const r of h.rows) {
    if (r.stop != null && r.price < r.stop) items.push({ tone: "critical", date: market.lastDate, text: `<b>${esc(r.name)}</b> under trailing stop (${px(r.stop)})`, sym: r.symbol });
    else if (r.stop != null && r.price < r.stop * 1.03) items.push({ tone: "warning", date: market.lastDate, text: `<b>${esc(r.name)}</b> nära trailing stop (${px(r.stop)})`, sym: r.symbol });
  }
  for (const a of state.alerts) {
    const p = lastPrice(market, a.symbol);
    const hit = p != null && (a.op === ">" ? p > a.price : p < a.price);
    if (hit) items.push({ tone: "warning", date: market.lastDate, text: `Kurslarm: <b>${esc(market.symbols[a.symbol]?.name || a.symbol)}</b> ${a.op === ">" ? "över" : "under"} ${px(a.price)} (nu ${px(p)})`, sym: a.symbol });
  }
  const watch = new Set(h.rows.map((r) => r.symbol));
  const evSyms = watch.size ? [...watch] : market.stocks.map((s) => s.symbol);
  for (const sym of evSyms) {
    const s = market.symbols[sym];
    if (!s) continue;
    for (const e of detectEvents(s, s.ind, 5)) items.push({ tone: e.tone, date: e.date, text: `<b>${esc(s.name)}</b>: ${esc(e.text)}`, sym });
  }
  items.sort((a, b) => (a.date < b.date ? 1 : -1));
  $("#ov-alerts").innerHTML = items.length
    ? `<div style="max-height:330px;overflow:auto">${items.slice(0, 40).map((e) => `<div class="event click" data-sym="${esc(e.sym)}" style="cursor:pointer"><span class="when">${fmtDate(e.date)}</span><span class="what"><span class="icon ${e.tone}">${ICON[e.tone] || "•"}</span> ${e.text}</span></div>`).join("")}</div>
       <p class="note">${watch.size ? "Händelser för dina innehav de senaste 5 handelsdagarna." : "Inga innehav – visar händelser för hela bevakningslistan."}</p>`
    : `<div class="empty">Inga larm eller signaler just nu.</div>`;
  root.querySelectorAll("#ov-alerts .event").forEach((el) => (el.onclick = () => { taSymbol = el.dataset.sym; show("analysis"); }));

  // Fördelning
  const { targets } = proposeOrders(state, market);
  const tmap = Object.fromEntries(targets.map((t) => [t.symbol, t.weight]));
  const maxW = Math.max(0.12, ...h.rows.map((r) => r.weight), ...targets.map((t) => t.weight), h.cash / h.total);
  const barRow = (name, w, tw, mx = maxW) => `<div class="row"><span class="nm" title="${esc(name)}">${esc(name)}</span><span class="track"><span class="fill" style="width:${(w / mx) * 100}%"></span>${tw != null ? `<span class="tgt" style="left:${(tw / mx) * 100}%" title="Målvikt ${pctU(tw)}"></span>` : ""}</span><span class="val">${pctU(w)}</span></div>`;
  $("#ov-alloc").innerHTML = h.rows.length
    ? h.rows.map((r) => barRow(r.name, r.weight, tmap[r.symbol] ?? 0)).join("") + barRow("Kassa", h.cash / h.total, null)
    : `<div class="empty">Inga innehav.</div>`;
  const sectors = {};
  h.rows.forEach((r) => (sectors[r.sector] = (sectors[r.sector] || 0) + r.weight));
  const secRows = Object.entries(sectors).sort((a, b) => b[1] - a[1]);
  $("#ov-sector").innerHTML = secRows.length
    ? secRows.map(([s, w]) => barRow(s, w, null, Math.max(...secRows.map((x) => x[1])))).join("") + `<p class="note">Sektortak: ${pctU(state.settings.maxSectorWeight, 0)}</p>`
    : `<div class="empty">Inga innehav.</div>`;
}

// ---------- Innehav ----------
function viewHoldings(root) {
  const h = holdings(state, market);
  const symOptions = market.stocks.map((s) => `<option value="${esc(s.symbol)}">${esc(s.name)} (${esc(s.symbol)})</option>`).join("");
  root.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>Innehav</h2><span class="note">Kurser per ${fmtDate(market.lastDate)} · värden i SEK</span></div>
      <div class="table-wrap">${h.rows.length ? `<table>
        <thead><tr><th>Aktie</th><th>Antal</th><th>GAV</th><th>Kurs</th><th>Värde (SEK)</th><th>Vikt</th><th>Orealiserat</th><th>Idag</th><th>Trailing stop</th><th class="l">Signal</th><th></th></tr></thead>
        <tbody>${h.rows.map((r) => `<tr>
          <td class="l"><div class="nm">${esc(r.name)}</div><div class="tk">${esc(r.symbol)} · ${esc(r.sector)}</div></td>
          <td>${nf0.format(r.qty)}</td>
          <td>${px(r.avgPrice / r.fx)} <span class="tk">${r.currency}</span></td>
          <td>${px(r.price)}</td>
          <td>${kr(r.value)}</td>
          <td>${pctU(r.weight)}</td>
          <td class="${cls(r.unrealized)}">${krS(r.unrealized)}<div class="tk">${pct(r.unrealizedPct)}</div></td>
          <td class="${cls(r.dayChange)}">${krS(r.dayChange)}</td>
          <td>${r.stop != null ? `${px(r.stop)}${r.price < r.stop ? ` <span class="sig critical">Utlöst</span>` : ""}` : "–"}</td>
          <td class="l">${sigHtml(r.score)}</td>
          <td><button class="small" data-ta="${esc(r.symbol)}">Analys</button> <button class="small" data-sell="${esc(r.symbol)}">Sälj</button></td>
        </tr>`).join("")}
          <tr><td class="l"><div class="nm">Likvida medel</div></td><td></td><td></td><td></td><td>${kr(h.cash)}</td><td>${pctU(h.cash / h.total)}</td><td></td><td></td><td></td><td></td><td></td></tr>
        </tbody>
        <tfoot><tr><th class="l">Summa</th><th></th><th></th><th></th><th>${kr(h.total)}</th><th>100 %</th><th class="${cls(h.rows.reduce((a, r) => a + r.unrealized, 0))}">${krS(h.rows.reduce((a, r) => a + r.unrealized, 0))}</th><th></th><th></th><th></th><th></th></tr></tfoot>
      </table>` : `<div class="empty">Inga innehav ännu. Gå till <a href="#manage" id="lnk-manage">Förvaltning</a> för ett förslag, eller registrera en affär nedan.</div>`}</div>
      <p class="note">Realiserat resultat: <span class="${cls(h.realized)}">${krS(h.realized)}</span> · Betalt courtage: ${kr(h.fees)}</p>
    </div>

    <div class="card" style="margin-top:14px">
      <h2>Registrera affär</h2>
      <form class="form" id="trade-form">
        <label>Aktie<select name="symbol" required>${symOptions}</select></label>
        <label>Typ<select name="type"><option value="buy">Köp</option><option value="sell">Sälj</option></select></label>
        <label>Datum<input type="date" name="date" value="${market.lastDate}" max="${market.lastDate}" required></label>
        <label>Antal<input type="number" name="qty" min="1" step="1" required></label>
        <label>Kurs (lokal valuta)<input type="number" name="price" step="any" min="0" required></label>
        <label>Courtage (kr)<input type="number" name="fee" step="any" min="0" placeholder="auto"></label>
        <button class="primary" type="submit">Registrera</button>
      </form>
      <p class="note" id="trade-hint"></p>
    </div>

    <div class="card" style="margin-top:14px">
      <div class="card-head"><h2>Transaktioner</h2>
        <div class="controls"><button id="export">Exportera JSON</button><label class="ghost" style="cursor:pointer"><input type="file" id="import" accept="application/json" hidden><span class="badge" style="padding:6px 10px">Importera JSON</span></label></div></div>
      <div class="table-wrap" id="tx-list"></div>
    </div>`;

  $("#lnk-manage")?.addEventListener("click", (e) => { e.preventDefault(); show("manage"); });
  root.querySelectorAll("[data-ta]").forEach((b) => (b.onclick = () => { taSymbol = b.dataset.ta; show("analysis"); }));
  const form = $("#trade-form");
  const hint = $("#trade-hint");
  const fillPrice = () => {
    const s = market.symbols[form.symbol.value];
    const p = priceOn(market, form.symbol.value, form.date.value);
    form.price.value = p != null ? +p.toFixed(4) : "";
    const fx = fxOn(market, s.currency, form.date.value);
    const q = +form.qty.value || 0;
    hint.textContent = `${s.currency !== "SEK" ? `Växelkurs ${s.currency}/SEK ${num(fx, 4)}. ` : ""}${q ? `Belopp ≈ ${kr(q * (+form.price.value) * (fx ?? 1))}, courtage ≈ ${kr(fee(state, q * (+form.price.value) * (fx ?? 1)))}.` : ""} Kassa: ${kr(h.cash)}.`;
  };
  form.symbol.onchange = fillPrice; form.date.onchange = fillPrice; form.qty.oninput = fillPrice;
  root.querySelectorAll("[data-sell]").forEach((b) => (b.onclick = () => {
    const r = h.rows.find((x) => x.symbol === b.dataset.sell);
    form.symbol.value = r.symbol; form.type.value = "sell"; form.qty.value = r.qty; fillPrice();
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  fillPrice();
  form.onsubmit = (e) => {
    e.preventDefault();
    const s = market.symbols[form.symbol.value];
    const fx = fxOn(market, s.currency, form.date.value);
    if (!fx) return toast("Växelkurs saknas för datumet");
    const qty = Math.floor(+form.qty.value), price = +form.price.value;
    if (form.type.value === "sell") {
      const held = h.rows.find((r) => r.symbol === s.symbol)?.qty ?? 0;
      if (qty > held) return toast(`Du äger bara ${held} st`);
    } else if (qty * price * fx > h.cash + 1) {
      if (!confirm("Affären överstiger kassan – registrera ändå (negativ kassa)?")) return;
    }
    addTrade(state, { date: form.date.value, symbol: s.symbol, type: form.type.value, qty, price, fx, feeSEK: form.fee.value === "" ? undefined : +form.fee.value });
    save(); toast("Affären registrerad"); show("holdings", { scroll: false });
  };

  const txs = [...state.transactions].sort((a, b) => (a.date === b.date ? b.seq - a.seq : a.date < b.date ? 1 : -1));
  $("#tx-list").innerHTML = txs.length ? `<table><thead><tr><th>Datum</th><th class="l">Typ</th><th class="l">Aktie</th><th>Antal</th><th>Kurs</th><th>Växelkurs</th><th>Belopp (SEK)</th><th>Courtage</th><th></th></tr></thead><tbody>
    ${txs.map((t) => `<tr><td class="l">${t.date}</td><td class="l">${t.type === "cash" ? (t.amount > 0 ? "Insättning" : "Uttag") : SIDE[t.type]}</td><td class="l">${esc(market.symbols[t.symbol]?.name || t.symbol || "")}</td><td>${t.qty ? nf0.format(t.qty) : ""}</td><td>${t.price ? px(t.price) : ""}</td><td>${t.fx && t.fx !== 1 ? num(t.fx, 4) : "SEK"}</td><td>${t.type === "cash" ? kr(t.amount) : kr(t.qty * t.price * t.fx)}</td><td>${t.fee ? kr(t.fee) : ""}</td><td><button class="small danger" data-del="${t.id}">Ta bort</button></td></tr>`).join("")}
  </tbody></table>` : `<div class="empty">Inga transaktioner.</div>`;
  root.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => {
    if (!confirm("Ta bort transaktionen?")) return;
    state.transactions = state.transactions.filter((t) => t.id !== b.dataset.del);
    save(); show("holdings", { scroll: false });
  }));
  $("#export").onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `portfolj-${market.lastDate}.json`; a.click();
  };
  $("#import").onchange = async (e) => {
    try {
      const s = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(s.transactions)) throw new Error();
      state = { ...loadState(), ...s, settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) } };
      save(); toast("Portföljen importerad"); show("holdings");
    } catch { toast("Ogiltig fil"); }
  };
}

// ---------- Förvaltning ----------
function viewManage(root, opts = {}) {
  const { orders, targets, holdings: h } = proposeOrders(state, market);
  const st = state.settings;
  const buys = orders.filter((o) => o.side === "buy").reduce((a, o) => a + o.valueSEK, 0);
  const sells = orders.filter((o) => o.side === "sell").reduce((a, o) => a + o.valueSEK, 0);
  root.innerHTML = `
    <div class="callout">
      <b>Strategi:</b> trendföljande momentum med riskstyrning. Aktier rangordnas efter en teknisk poäng (trend 35 %, momentum 35 %, MACD 15 %, RSI 15 %).
      Köp kräver poäng ≥ ${st.minScore}${st.trendFilter ? " och kurs över SMA200" : ""}. Upp till ${st.maxPositions} innehav viktas med inverterad volatilitet,
      max ${pctU(st.maxWeight, 0)} per aktie och ${pctU(st.maxSectorWeight, 0)} per sektor, ${pctU(st.cashBuffer, 0)} i kassa. Innehav säljs vid poäng under ${st.holdScore},
      fall under SMA200 eller när trailing stop (${st.atrStop} × ATR) utlöses. Ombalansering sker bara vid avvikelse över ${pctU(st.rebalanceBand, 0)}.
      Parametrarna ändras under <a href="#settings" id="lnk-settings">Inställningar</a>.
    </div>
    <div class="grid g2">
      <div class="card">
        <div class="card-head"><h2>Föreslagna order</h2><span class="note">Kurser per ${fmtDate(market.lastDate)}</span></div>
        ${orders.length ? `<div class="table-wrap"><table>
          <thead><tr><th><input type="checkbox" id="chk-all" checked aria-label="Markera alla"></th><th class="l">Order</th><th class="l">Aktie</th><th>Antal</th><th>Kurs</th><th>Belopp (SEK)</th><th class="l">Signal</th><th class="l">Motivering</th></tr></thead>
          <tbody>${orders.map((o, k) => `<tr><td><input type="checkbox" class="chk" data-k="${k}" checked aria-label="Välj order"></td>
            <td class="l"><span class="sig ${o.side === "buy" ? "good" : "critical"}">${SIDE[o.side]}</span></td>
            <td class="l"><div class="nm">${esc(o.name)}</div><div class="tk">${esc(o.symbol)}</div></td>
            <td>${nf0.format(o.qty)}</td><td>${px(o.price)} <span class="tk">${o.currency}</span></td><td>${kr(o.valueSEK)}</td>
            <td class="l">${sigHtml(o.score)}</td><td class="l">${esc(o.reason)}</td></tr>`).join("")}</tbody>
        </table></div>
        <p class="note">Köp ${kr(buys)} · Sälj ${kr(sells)} · Uppskattat courtage ${kr(orders.reduce((a, o) => a + fee(state, o.valueSEK), 0))}</p>
        <div class="controls"><button class="primary" id="exec">Genomför markerade order</button><span class="note">Registreras till stängningskurs ${fmtDate(market.lastDate)}. Lägg själv motsvarande order hos din mäklare.</span></div>`
        : `<div class="empty">Portföljen ligger i linje med strategin – inga order behövs just nu.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Målportfölj</h2><span class="note">${targets.length} aktier · ${pctU(targets.reduce((a, t) => a + t.weight, 0))} investerat</span></div>
        <div class="bars">${targets.map((t) => `<div class="row"><span class="nm">${esc(market.symbols[t.symbol].name)}</span><span class="track"><span class="fill" style="width:${(t.weight / st.maxWeight) * 100}%"></span></span><span class="val">${pctU(t.weight)}</span></div>`).join("") || `<div class="empty">Inga aktier uppfyller köpkriterierna – strategin ligger i kassa.</div>`}</div>
        <p class="note">Värde i SEK: ${kr(h.total)} · Kassareserv ${kr(h.total * st.cashBuffer)}</p>
      </div>
    </div>
    <div class="card" style="margin-top:14px">
      <div class="card-head"><h2>Backtest av strategin</h2>
        <div class="controls"><span class="seg" id="bt-range"><button data-d="126">6 mån</button><button data-d="252" class="on">1 år</button><button data-d="999">Max</button></span><button id="bt-run">Kör backtest</button></div></div>
      <div id="bt-out"><p class="note">Simulerar strategin med ${kr(START_CAPITAL)}, månatlig ombalansering, dagliga trailing stops och courtage – med samma parametrar som ovan. Historisk avkastning är ingen garanti för framtida resultat.</p></div>
    </div>`;

  $("#lnk-settings").onclick = (e) => { e.preventDefault(); show("settings"); };
  const all = $("#chk-all");
  if (all) all.onchange = () => root.querySelectorAll(".chk").forEach((c) => (c.checked = all.checked));
  const exec = $("#exec");
  if (exec) exec.onclick = () => {
    const chosen = [...root.querySelectorAll(".chk")].filter((c) => c.checked).map((c) => orders[+c.dataset.k]);
    if (!chosen.length) return toast("Inga order markerade");
    if (!confirm(`Registrera ${chosen.length} order i portföljen?`)) return;
    chosen.sort((a, b) => (a.side === b.side ? 0 : a.side === "sell" ? -1 : 1));
    for (const o of chosen) addTrade(state, { date: market.lastDate, symbol: o.symbol, type: o.side, qty: o.qty, price: o.price, fx: o.fx });
    save(); toast(`${chosen.length} order registrerade`); show("manage");
  };
  let days = 252;
  root.querySelectorAll("#bt-range button").forEach((b) => (b.onclick = () => {
    days = +b.dataset.d;
    root.querySelectorAll("#bt-range button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  const run = () => {
    const out = $("#bt-out");
    out.innerHTML = `<p class="note">Beräknar …</p>`;
    setTimeout(() => {
      const bt = backtest(market, state.settings, days);
      if (!bt) { out.innerHTML = `<div class="empty">För lite historik för backtest.</div>`; return; }
      const s = bt.stats, b = bt.benchStats;
      const row = (l, a, bb, f) => `<tr><td class="l">${l}</td><td>${f(a)}</td><td>${b ? f(bb) : "–"}</td></tr>`;
      out.innerHTML = `${market.demo ? `<div class="callout"><span class="badge demo">DEMO</span> Backtesten körs på simulerade kurser.</div>` : ""}
        <div class="grid g2"><div id="bt-chart"></div>
        <div><table><thead><tr><th class="l">Nyckeltal</th><th>Strategi</th><th>${esc(market.bench?.name || "Index")}</th></tr></thead><tbody>
          ${row("Total avkastning", s.total, b?.total, pct)}
          ${row("Årstakt (CAGR)", s.cagr, b?.cagr, pct)}
          ${row("Volatilitet", s.vol, b?.vol, pctU)}
          ${row("Sharpekvot", s.sharpe, b?.sharpe, (v) => num(v))}
          ${row("Största nedgång", s.maxDD, b?.maxDD, pct)}
          <tr><td class="l">Slutvärde</td><td>${kr(bt.value.at(-1))}</td><td>${kr(bt.bench.at(-1))}</td></tr>
          <tr><td class="l">Antal affärer / courtage</td><td>${bt.trades} / ${kr(bt.fees)}</td><td>–</td></tr>
        </tbody></table></div></div>`;
      charts.push(new Chart($("#bt-chart"), {
        dates: bt.dates, height: 280,
        panels: [{ yFormat: fmtAxis, series: [
          { type: "line", name: "Strategin", color: css("--series-1"), values: bt.value },
          { type: "line", name: market.bench?.name || "Index", color: css("--series-2"), values: bt.bench, width: 1.5 },
        ] }],
      }));
    }, 20);
  };
  $("#bt-run").onclick = run;
  if (opts.runBacktest) run();
}

// ---------- Teknisk analys ----------
function viewAnalysis(root) {
  if (!taSymbol || !market.symbols[taSymbol]) taSymbol = holdings(state, market).rows[0]?.symbol || market.stocks[0].symbol;
  const s = market.symbols[taSymbol];
  const st = stockStats(s);
  const held = new Set(holdings(state, market).rows.map((r) => r.symbol));
  const opt = (x) => `<option value="${esc(x.symbol)}" ${x.symbol === taSymbol ? "selected" : ""}>${esc(x.name)} (${esc(x.symbol)})</option>`;
  const heldList = market.stocks.filter((x) => held.has(x.symbol));
  const sr = supportResistance(s.h, s.l, s.c);
  const events = detectEvents(s, s.ind, 30);
  const bmk = market.bench;
  let b = null;
  if (bmk && s !== bmk) {
    const n = Math.min(252, s.c.length - 1);
    const dates = s.t.slice(-n - 1);
    const sp = dates.map((d) => priceOn(market, s.symbol, d)), bp = dates.map((d) => priceOn(market, bmk.symbol, d));
    b = beta(dailyReturns(sp), dailyReturns(bp));
  }
  const parts = st.parts || {};
  const partRow = (l, v) => `<div>${l}</div><div class="${cls(v)}">${v == null ? "–" : (v > 0 ? "+" : "") + Math.round(v * 100)}</div>`;
  const alerts = state.alerts.filter((a) => a.symbol === taSymbol);

  root.innerHTML = `
    <div class="card-head" style="margin-bottom:12px">
      <div class="controls">
        <select id="ta-sym">${heldList.length ? `<optgroup label="Innehav">${heldList.map(opt).join("")}</optgroup>` : ""}<optgroup label="Bevakning">${market.stocks.filter((x) => !held.has(x.symbol)).map(opt).join("")}</optgroup><optgroup label="Index">${bmk ? opt(bmk) : ""}</optgroup></select>
        <span class="seg" id="ta-range">${[[63, "3 mån"], [126, "6 mån"], [252, "1 år"], [9999, "2 år"]].map(([d, l]) => `<button data-d="${d}" class="${d === taRange ? "on" : ""}">${l}</button>`).join("")}</span>
        <span class="seg" id="ta-type"><button data-c="1" class="${taCandles ? "on" : ""}">Candlesticks</button><button data-c="0" class="${!taCandles ? "on" : ""}">Linje</button></span>
      </div>
      <div><b style="font-size:18px">${px(st.price)}</b> <span class="muted">${esc(s.currency)}</span> <span class="${cls(st.d1)}">${pct(st.d1, 2)}</span> · ${sigHtml(st.score)}</div>
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-head"><h2>${esc(s.name)} <span class="muted" style="font-weight:400">${esc(s.symbol)}</span></h2></div><div id="ta-chart"></div></div>
      <div class="card">
        <h2>Teknisk sammanfattning</h2>
        <div class="kv">
          ${partRow("Trend (SMA50/200)", parts.trend)}${partRow("Momentum (3/6/12 mån)", parts.momentum)}${partRow("MACD", parts.macd)}${partRow("RSI", parts.rsi)}
          <div><b>Sammanvägd poäng</b></div><div>${sigHtml(st.score)}</div>
        </div>
        <h3>Nyckeltal</h3>
        <div class="kv">
          <div>1 dag / 1 mån</div><div><span class="${cls(st.d1)}">${pct(st.d1)}</span> / <span class="${cls(st.m1)}">${pct(st.m1)}</span></div>
          <div>3 mån / 6 mån</div><div><span class="${cls(st.m3)}">${pct(st.m3)}</span> / <span class="${cls(st.m6)}">${pct(st.m6)}</span></div>
          <div>I år / 1 år</div><div><span class="${cls(st.ytd)}">${pct(st.ytd)}</span> / <span class="${cls(st.y1)}">${pct(st.y1)}</span></div>
          <div>52 v högsta / lägsta</div><div>${px(st.hi52)} / ${px(st.lo52)}</div>
          <div>RSI(14)</div><div>${num(st.rsi, 1)}</div>
          <div>ADX(14) – trendstyrka</div><div>${num(st.adx, 1)} ${st.adx == null ? "" : st.adx > 25 ? "(stark)" : st.adx < 20 ? "(svag)" : ""}</div>
          <div>ATR(14)</div><div>${px(st.atr)} (${pctU(st.atr / st.price)})</div>
          <div>Volatilitet (60 d, årstakt)</div><div>${pctU(st.vol)}</div>
          ${b != null ? `<div>Beta mot ${esc(bmk.name)}</div><div>${num(b)}</div>` : ""}
          <div>SMA50 / SMA200</div><div>${px(s.ind.sma50.at(-1))} / ${px(s.ind.sma200.at(-1))}</div>
        </div>
        <h3>Stöd &amp; motstånd</h3>
        <div class="kv">
          ${sr.resistance.slice().reverse().map((x) => `<div>Motstånd</div><div>${px(x.level)} <span class="muted">(${pct(x.level / st.price - 1)})</span></div>`).join("")}
          ${sr.support.map((x) => `<div>Stöd</div><div>${px(x.level)} <span class="muted">(${pct(x.level / st.price - 1)})</span></div>`).join("")}
          ${!sr.support.length && !sr.resistance.length ? "<div>–</div><div></div>" : ""}
        </div>
        <h3>Händelser (30 dagar)</h3>
        ${events.length ? events.map((e) => `<div class="event"><span class="when">${fmtDate(e.date)}</span><span class="what"><span class="icon ${e.tone}">${ICON[e.tone]}</span> ${esc(e.text)}</span></div>`).join("") : `<p class="note">Inga signaler.</p>`}
        <h3>Kurslarm</h3>
        ${alerts.map((a) => `<div class="event"><span class="what">${a.op === ">" ? "Över" : "Under"} ${px(a.price)}</span><button class="small danger" data-delalert="${a.id}">Ta bort</button></div>`).join("")}
        <form class="form" id="alert-form" style="margin-top:6px">
          <select name="op"><option value=">">Över</option><option value="<">Under</option></select>
          <input type="number" name="price" step="any" required value="${+(sr.resistance[0]?.level ?? st.price * 1.05).toFixed(2)}">
          <button type="submit">Lägg till larm</button>
        </form>
      </div>
    </div>
    ${s.news?.length ? `<div class="card" style="margin-top:14px"><h2>Nyheter</h2>${newsList(s.news.map((n) => ({ ...n, sym: s.symbol })))}</div>` : ""}`;

  $("#ta-sym").onchange = (e) => { taSymbol = e.target.value; show("analysis", { scroll: false }); };
  root.querySelectorAll("#ta-range button").forEach((bt) => (bt.onclick = () => { taRange = +bt.dataset.d; show("analysis", { scroll: false }); }));
  root.querySelectorAll("#ta-type button").forEach((bt) => (bt.onclick = () => { taCandles = bt.dataset.c === "1"; show("analysis", { scroll: false }); }));
  $("#alert-form").onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    state.alerts.push({ id: String(Date.now()), symbol: taSymbol, op: f.op.value, price: +f.price.value });
    save(); toast("Larm tillagt"); show("analysis", { scroll: false });
  };
  root.querySelectorAll("[data-delalert]").forEach((bt) => (bt.onclick = () => {
    state.alerts = state.alerts.filter((a) => a.id !== bt.dataset.delalert);
    save(); show("analysis", { scroll: false });
  }));

  // Diagram
  const n = s.c.length, from = Math.max(0, n - taRange);
  const sl = (a) => a.slice(from);
  const ind = s.ind;
  const holdRow = holdings(state, market).rows.find((r) => r.symbol === taSymbol);
  const hlines = [];
  if (holdRow) {
    hlines.push({ value: holdRow.avgPrice / holdRow.fx, color: css("--text-secondary"), label: "GAV" });
    if (holdRow.stop) hlines.push({ value: holdRow.stop, color: css("--critical"), label: "Trailing stop" });
  }
  alerts.forEach((a) => hlines.push({ value: a.price, color: css("--warning"), label: "Larm", dash: [2, 3] }));
  const priceSeries = taCandles
    ? { type: "candles", name: "Kurs", o: sl(s.o), h: sl(s.h), l: sl(s.l), c: sl(s.c), swatch: css("--up") }
    : { type: "line", name: "Kurs", color: css("--series-1"), values: sl(s.c) };
  const up = css("--up"), dn = css("--down");
  const closes = sl(s.c), opens = sl(s.o);
  const hist = sl(ind.macd.hist);
  charts.push(new Chart($("#ta-chart"), {
    dates: sl(s.t), height: 560,
    panels: [
      { weight: 3.2, hlines, series: [
        { type: "band", name: "Bollinger (20, 2)", color: css("--band"), swatch: css("--axis"), upper: sl(ind.bb.upper), lower: sl(ind.bb.lower) },
        priceSeries,
        { type: "line", name: "SMA20", color: css("--series-2"), values: sl(ind.sma20), width: 1.5 },
        { type: "line", name: "SMA50", color: css("--series-3"), values: sl(ind.sma50), width: 1.5 },
        { type: "line", name: "SMA200", color: css("--series-7"), values: sl(ind.sma200), width: 1.5 },
      ] },
      { weight: 0.8, title: "Volym", yFormat: fmtAxis, zeroBase: true, series: [
        { type: "bars", name: "Volym", values: sl(s.v), color: css("--axis"), colors: (i) => (closes[i] >= opens[i] ? up : dn), legend: false },
      ] },
      { weight: 1, title: "RSI (14)", range: [0, 100], guides: [30, 70], series: [
        { type: "line", name: "RSI", color: css("--series-1"), values: sl(ind.rsi), width: 1.5, legend: false },
      ] },
      { weight: 1.1, title: "MACD (12, 26, 9)", series: [
        { type: "bars", name: "MACD-histogram", values: hist, color: css("--axis"), colors: (i) => (hist[i] >= 0 ? up : dn), legend: false },
        { type: "line", name: "MACD", color: css("--series-1"), values: sl(ind.macd.line), width: 1.5, legend: false },
        { type: "line", name: "Signal", color: css("--series-2"), values: sl(ind.macd.signal), width: 1.5, legend: false },
      ] },
    ],
  }));
}

// ---------- Trender ----------
function viewTrends(root) {
  const stats = market.stocks.map(stockStats);
  const held = new Set(holdings(state, market).rows.map((r) => r.symbol));
  const sectors = {};
  stats.forEach((x) => { (sectors[x.s.sector] ||= []).push(x); });
  const secRows = Object.entries(sectors).map(([k, v]) => ({ k, m3: avg(v.map((x) => x.m3)), score: avg(v.map((x) => x.score)), n: v.length })).sort((a, b) => b.m3 - a.m3);
  const maxAbs = Math.max(0.05, ...secRows.map((x) => Math.abs(x.m3)));
  const allEvents = [];
  for (const x of stats) for (const e of detectEvents(x.s, x.s.ind, 10)) allEvents.push({ ...e, s: x.s });
  allEvents.sort((a, b) => (a.date < b.date ? 1 : -1));
  const strong = stats.filter((x) => x.score != null).sort((a, b) => b.score - a.score);

  root.innerHTML = `
    <div class="tiles">
      <div class="tile"><div class="l">Över SMA200</div><div class="v">${stats.filter((x) => x.above200).length} / ${stats.length}</div><div class="d muted">långsiktig upptrend</div></div>
      <div class="tile"><div class="l">Över SMA50</div><div class="v">${stats.filter((x) => x.above50).length} / ${stats.length}</div><div class="d muted">medellång upptrend</div></div>
      <div class="tile"><div class="l">Överköpta (RSI &gt; 70)</div><div class="v">${stats.filter((x) => x.rsi > 70).length}</div><div class="d muted">${stats.filter((x) => x.rsi > 70).map((x) => esc(x.s.name)).slice(0, 3).join(", ") || "–"}</div></div>
      <div class="tile"><div class="l">Översålda (RSI &lt; 30)</div><div class="v">${stats.filter((x) => x.rsi < 30).length}</div><div class="d muted">${stats.filter((x) => x.rsi < 30).map((x) => esc(x.s.name)).slice(0, 3).join(", ") || "–"}</div></div>
      <div class="tile"><div class="l">Starkast just nu</div><div class="v" style="font-size:17px">${esc(strong[0]?.s.name || "–")}</div><div class="d">${sigHtml(strong[0]?.score)}</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>Trendscreener</h2><span class="note">Klicka på en rad för teknisk analys · klicka på rubrik för att sortera</span></div>
      <div class="table-wrap" id="screener"></div></div>
    <div class="grid g2e" style="margin-top:14px">
      <div class="card"><h2>Sektortrender (snitt 3 mån)</h2><div class="bars">${secRows.map((x) => `<div class="row"><span class="nm">${esc(x.k)} <span class="muted">(${x.n})</span></span><span class="track"><span class="fill ${x.m3 < 0 ? "neg-fill" : ""}" style="width:${(Math.abs(x.m3) / maxAbs) * 100}%"></span></span><span class="val ${cls(x.m3)}">${pct(x.m3)}</span></div>`).join("")}</div></div>
      <div class="card"><h2>Signaler senaste 10 handelsdagarna</h2><div style="max-height:420px;overflow:auto">${allEvents.length ? allEvents.map((e) => `<div class="event click" data-sym="${esc(e.s.symbol)}" style="cursor:pointer"><span class="when">${fmtDate(e.date)}</span><span class="what"><span class="icon ${e.tone}">${ICON[e.tone]}</span> <b>${esc(e.s.name)}</b>: ${esc(e.text)}</span></div>`).join("") : `<div class="empty">Inga signaler.</div>`}</div></div>
    </div>`;
  root.querySelectorAll(".event.click").forEach((el) => (el.onclick = () => { taSymbol = el.dataset.sym; show("analysis"); }));

  const cols = [
    ["name", "Aktie", (x) => `<div class="nm">${esc(x.s.name)}${held.has(x.s.symbol) ? ` <span class="badge">innehav</span>` : ""}</div><div class="tk">${esc(x.s.symbol)} · ${esc(x.s.sector)}</div>`, "l"],
    ["price", "Kurs", (x) => `${px(x.price)} <span class="tk">${x.s.currency}</span>`],
    ["d1", "1 d", (x) => `<span class="${cls(x.d1)}">${pct(x.d1)}</span>`],
    ["m1", "1 mån", (x) => `<span class="${cls(x.m1)}">${pct(x.m1)}</span>`],
    ["m3", "3 mån", (x) => `<span class="${cls(x.m3)}">${pct(x.m3)}</span>`],
    ["m6", "6 mån", (x) => `<span class="${cls(x.m6)}">${pct(x.m6)}</span>`],
    ["y1", "1 år", (x) => `<span class="${cls(x.y1)}">${pct(x.y1)}</span>`],
    ["spark", "3 mån", (x) => sparkline(x.s.c.slice(-63)), "", false],
    ["rsi", "RSI", (x) => num(x.rsi, 0)],
    ["adx", "ADX", (x) => num(x.adx, 0)],
    ["trend", "SMA50 / 200", (x) => `${x.above50 == null ? "–" : x.above50 ? "▲" : "▼"} / ${x.above200 == null ? "–" : x.above200 ? "▲" : "▼"}`],
    ["vol", "Volatilitet", (x) => pctU(x.vol, 0)],
    ["score", "Signal", (x) => sigHtml(x.score), "l"],
  ];
  const render = () => {
    const { key, dir } = ui.trendsSort;
    const val = (x) => (key === "name" ? x.s.name : key === "trend" ? (x.above50 ? 1 : 0) + (x.above200 ? 2 : 0) : x[key]);
    const rows = [...stats].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null) return 1; if (vb == null) return -1;
      return (typeof va === "string" ? va.localeCompare(vb, "sv") : va - vb) * dir;
    });
    $("#screener").innerHTML = `<table><thead><tr>${cols.map(([k, l, , c, sortable]) => `<th class="${c || ""} ${sortable === false ? "" : "sortable"}" data-k="${k}">${l}${k === key ? (dir > 0 ? " ↑" : " ↓") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((x) => `<tr class="click" data-sym="${esc(x.s.symbol)}">${cols.map(([, , f, c]) => `<td class="${c || ""}">${f(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    root.querySelectorAll("#screener th.sortable").forEach((th) => (th.onclick = () => {
      const k = th.dataset.k;
      ui.trendsSort = { key: k, dir: ui.trendsSort.key === k ? -ui.trendsSort.dir : k === "name" ? 1 : -1 };
      render();
    }));
    root.querySelectorAll("#screener tr.click").forEach((tr) => (tr.onclick = () => { taSymbol = tr.dataset.sym; show("analysis"); }));
  };
  render();
}
const avg = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0; };

// ---------- Nyheter ----------
function newsList(items) {
  return items.map((n) => `<div class="news-item"><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>
    <div class="meta">${esc(market.symbols[n.sym]?.name || n.sym)}${n.date ? " · " + new Date(n.date).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" }) : ""}</div></div>`).join("");
}

function viewNews(root) {
  const held = new Set(holdings(state, market).rows.map((r) => r.symbol));
  const f = ui.newsFilter === "held" && !held.size ? "all" : ui.newsFilter;
  const items = [];
  for (const s of market.stocks) {
    if (f === "held" && !held.has(s.symbol)) continue;
    if (f !== "held" && f !== "all" && f !== s.symbol) continue;
    for (const n of s.news || []) items.push({ ...n, sym: s.symbol });
  }
  const seen = new Set();
  const uniq = items.filter((n) => (seen.has(n.link) ? false : seen.add(n.link))).sort((a, b) => ((a.date || "") < (b.date || "") ? 1 : -1));
  root.innerHTML = `<div class="card"><div class="card-head"><h2>Nyheter</h2>
      <select id="news-f"><option value="held" ${f === "held" ? "selected" : ""}>Mina innehav</option><option value="all" ${f === "all" ? "selected" : ""}>Hela bevakningslistan</option>${market.stocks.map((s) => `<option value="${esc(s.symbol)}" ${f === s.symbol ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></div>
    ${uniq.length ? newsList(uniq.slice(0, 120)) : `<div class="empty">${market.demo ? "Nyheter hämtas tillsammans med riktiga kurser av GitHub Action – se Inställningar." : "Inga nyheter för urvalet."}</div>`}
    <p class="note">Rubriker från datakällan (EODHD eller Yahoo Finance), uppdateras vid varje datahämtning.</p></div>`;
  $("#news-f").onchange = (e) => { ui.newsFilter = e.target.value; show("news", { scroll: false }); };
}

// ---------- Inställningar ----------
function viewSettings(root) {
  const st = state.settings;
  const fields = [
    ["maxPositions", "Antal innehav i målportföljen", "", 1, 1, 30],
    ["maxWeight", "Max vikt per aktie", "andel, t.ex. 0,10 = 10 %", 0.01, 0.02, 1],
    ["maxSectorWeight", "Max vikt per sektor", "andel", 0.01, 0.05, 1],
    ["cashBuffer", "Kassareserv", "andel som alltid ligger likvid", 0.01, 0, 0.9],
    ["minScore", "Lägsta poäng för köp", "−100 … 100", 1, -100, 100],
    ["holdScore", "Sälj under poäng", "−100 … 100", 1, -100, 100],
    ["atrStop", "Trailing stop (× ATR)", "0 = av", 0.1, 0, 10],
    ["rebalanceBand", "Ombalanseringströskel", "andel av portföljen", 0.005, 0, 0.5],
    ["courtagePct", "Courtage (andel)", "0,00069 = 0,069 %", 0.00001, 0, 0.05],
    ["courtageMin", "Minsta courtage (kr)", "", 1, 0, 1000],
  ];
  const repo = location.hostname.endsWith("github.io") ? `https://github.com/${location.hostname.split(".")[0]}/${location.hostname}` : null;
  root.innerHTML = `<div class="grid g2e">
    <div class="card settings"><h2>Strategiparametrar</h2>
      <form id="set-form">
        ${fields.map(([k, l, help, step, min, max]) => `<label><span>${l}${help ? `<small>${help}</small>` : ""}</span><input type="number" name="${k}" value="${st[k] === 0 ? 0 : st[k]}" step="${step}" min="${min}" max="${max}"></label>`).join("")}
        <label><span>Trendfilter<small>köp bara aktier över SMA200</small></span><input type="checkbox" name="trendFilter" ${st.trendFilter ? "checked" : ""} style="justify-self:start"></label>
        <div class="controls" style="margin-top:12px"><button class="primary" type="submit">Spara</button><button type="button" id="set-reset">Återställ standard</button></div>
      </form>
    </div>
    <div>
      <div class="card"><h2>Marknadsdata</h2>
        <div class="kv">
          <div>Källa</div><div>${esc(market.source || "–")}${market.demo ? ` <span class="badge demo">DEMO</span>` : ""}</div>
          <div>Senaste handelsdag</div><div>${fmtDate(market.lastDate)}</div>
          <div>Antal bevakade aktier</div><div>${market.stocks.length}</div>
        </div>
        <p class="note">Kurser och nyheter hämtas av GitHub Action-flödet <b>Uppdatera marknadsdata</b> (<code>.github/workflows/market-data.yml</code>) varje vardag efter börsens stängning och sparas i <code>portfolj/data/market.json</code>.
        Kör flödet manuellt under fliken <i>Actions</i> i GitHub-repot ${repo ? `(<a href="${repo}/actions" target="_blank" rel="noopener">öppna</a>)` : ""} för att hämta data direkt.
        Datakällan är EODHD när hemligheten <code>EODHD_API_KEY</code> finns i repot, annars Yahoo Finance (som spärrar GitHub Actions). Lägg till eller ta bort aktier i <code>portfolj/data/universe.json</code> (Yahoo-symboler, t.ex. <code>VOLV-B.ST</code>; avvikande EODHD-kod anges i fältet <code>eodhd</code>).</p>
      </div>
      <div class="card" style="margin-top:14px"><h2>Portfölj</h2>
        <div class="kv"><div>Startkapital</div><div>${kr(state.startCapital)}</div><div>Transaktioner</div><div>${state.transactions.length}</div></div>
        <p class="note">Portföljen sparas i webbläsarens lokala lagring på den här enheten. Använd Exportera/Importera under Innehav för att flytta den.</p>
        <button class="danger" id="reset-all">Nollställ portföljen</button>
      </div>
    </div></div>`;
  $("#set-form").onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    for (const [k] of fields) { const v = parseFloat(f[k].value); if (isFinite(v)) st[k] = v; }
    st.maxPositions = Math.max(1, Math.round(st.maxPositions));
    st.trendFilter = f.trendFilter.checked;
    save(); toast("Inställningarna sparade");
  };
  $("#set-reset").onclick = () => { state.settings = { ...DEFAULT_SETTINGS }; save(); show("settings", { scroll: false }); };
  $("#reset-all").onclick = () => {
    if (!confirm("Ta bort alla transaktioner och larm och börja om med 3 000 000 kr?")) return;
    state.transactions = []; state.alerts = [];
    save(); toast("Portföljen nollställd"); show("overview");
  };
}

const VIEWS = { overview: viewOverview, holdings: viewHoldings, manage: viewManage, analysis: viewAnalysis, trends: viewTrends, news: viewNews, settings: viewSettings };

// ---------- Start ----------
function initTheme() {
  const saved = localStorage.getItem("portfolj.theme");
  if (saved) document.documentElement.dataset.theme = saved;
  $("#theme-toggle").onclick = () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("portfolj.theme", next);
    show(current, { scroll: false });
  };
}

async function main() {
  initTheme();
  state = loadState();
  try {
    market = await loadMarket();
  } catch (e) {
    $("#view").innerHTML = `<div class="card empty">Kunde inte ladda data: ${esc(e.message)}</div>`;
    return;
  }
  renderHeader();
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => show(b.dataset.view)));
  const [v, sym] = location.hash.slice(1).split("/");
  if (sym) taSymbol = decodeURIComponent(sym);
  show(VIEWS[v] ? v : "overview");
}

main();
