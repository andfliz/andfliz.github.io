// Liten canvas-baserad diagrammotor: flera paneler med gemensam x-axel
// (handelsdagar), hårkors och tooltip. Färger läses från CSS-variabler så
// att ljust/mörkt tema följer med.

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function niceTicks(min, max, count = 5) {
  if (!isFinite(min) || !isFinite(max)) return [];
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

/**
 * opts = {
 *   dates: [...],
 *   panels: [{ weight, yFormat, range:[min,max]?, guides:[30,70]?,
 *     series: [{ type:'line'|'candles'|'bars'|'band'|'area', name, color, values,
 *                upper, lower, o,h,l,c, colors(i)?, dash, width, legend:false? }] }],
 *   tooltipFormat: (i) => html   (valfri, annars genereras)
 * }
 */
export class Chart {
  constructor(container, opts) {
    this.el = container;
    this.opts = opts;
    this.el.classList.add("chart");
    this.el.innerHTML = "";
    this.legend = document.createElement("div");
    this.legend.className = "chart-legend";
    this.canvas = document.createElement("canvas");
    this.tip = document.createElement("div");
    this.tip.className = "chart-tip";
    this.tip.hidden = true;
    this.el.append(this.legend, this.canvas, this.tip);
    this.hover = null;
    this.renderLegend();
    this.canvas.addEventListener("pointermove", (e) => this.onMove(e));
    this.canvas.addEventListener("pointerleave", () => { this.hover = null; this.tip.hidden = true; this.draw(); });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
  }

  destroy() { this.ro.disconnect(); }

  renderLegend() {
    const items = [];
    for (const p of this.opts.panels) for (const s of p.series) {
      if (s.legend === false || !s.name) continue;
      const sw = s.type === "band" || s.type === "bars" || s.type === "candles"
        ? `<span class="sw sw-box" style="background:${s.swatch || s.color}"></span>`
        : `<span class="sw sw-line${s.dash ? " dashed" : ""}" style="border-color:${s.color}"></span>`;
      items.push(`<span class="li">${sw}${s.name}</span>`);
    }
    this.legend.innerHTML = items.join("");
    this.legend.hidden = items.length < 2 && !this.opts.forceLegend;
  }

  layout() {
    const w = this.el.clientWidth, h = this.opts.height || 360;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + "px"; this.canvas.style.height = h + "px";
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = { l: 8, r: 62, t: 6, b: 22 };
    const gap = 10;
    const totalW = this.opts.panels.reduce((a, p) => a + (p.weight || 1), 0);
    const avail = h - pad.t - pad.b - gap * (this.opts.panels.length - 1);
    let y = pad.t;
    this.rects = this.opts.panels.map((p) => {
      const ph = (avail * (p.weight || 1)) / totalW;
      const r = { x: pad.l, y, w: w - pad.l - pad.r, h: ph };
      y += ph + gap;
      return r;
    });
    this.W = w; this.H = h; this.pad = pad;
    return ctx;
  }

  xOf(i) {
    const n = this.opts.dates.length, r = this.rects[0];
    return r.x + ((i + 0.5) * r.w) / n;
  }

  panelRange(p) {
    if (p.range) return p.range;
    let lo = Infinity, hi = -Infinity;
    const take = (v) => { if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
    for (const s of p.series) {
      if (s.type === "candles") { s.h.forEach(take); s.l.forEach(take); }
      else if (s.type === "band") { s.upper.forEach(take); s.lower.forEach(take); }
      else s.values.forEach(take);
      if (s.type === "bars" || s.type === "area") take(0);
    }
    (p.hlines || []).forEach((hl) => take(hl.value));
    if (lo === Infinity) return [0, 1];
    const m = (hi - lo) * 0.06 || Math.abs(hi) * 0.05 || 1;
    return [p.zeroBase ? Math.min(0, lo) : lo - m, hi + m];
  }

  draw() {
    if (!this.el.isConnected || !this.el.clientWidth) return;
    const ctx = this.layout();
    const ink2 = cssVar("--text-secondary"), grid = cssVar("--grid"), axis = cssVar("--axis");
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
    const n = this.opts.dates.length;
    const bw = Math.max(1, (this.rects[0].w / n) * 0.7);

    this.opts.panels.forEach((p, pi) => {
      const r = this.rects[pi];
      const [lo, hi] = this.panelRange(p);
      const yOf = (v) => r.y + r.h - ((v - lo) / (hi - lo)) * r.h;
      p._y = yOf; p._lo = lo; p._hi = hi;
      // rutnät + y-axel
      ctx.fillStyle = ink2; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      const ticks = niceTicks(lo, hi, Math.max(2, Math.round(r.h / 45)));
      for (const t of ticks) {
        const y = Math.round(yOf(t)) + 0.5;
        ctx.strokeStyle = grid; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); ctx.stroke();
        ctx.fillText((p.yFormat || fmtAxis)(t), r.x + r.w + 6, y);
      }
      for (const g of p.guides || []) {
        const y = Math.round(yOf(g)) + 0.5;
        ctx.strokeStyle = axis; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y - 1, r.w, r.h + 2); ctx.clip();
      for (const s of p.series) this.drawSeries(ctx, s, yOf, bw, r);
      for (const hl of p.hlines || []) {
        const y = Math.round(yOf(hl.value)) + 0.5;
        ctx.strokeStyle = hl.color; ctx.lineWidth = 1; ctx.setLineDash(hl.dash || [6, 4]);
        ctx.beginPath(); ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.restore();
      for (const hl of p.hlines || []) {
        if (!hl.label) continue;
        const y = yOf(hl.value);
        if (y < r.y || y > r.y + r.h) continue;
        ctx.fillStyle = ink2; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
        ctx.fillText(hl.label, r.x + r.w - 4, y - 2);
      }
      if (p.title) {
        ctx.fillStyle = ink2; ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(p.title, r.x + 4, r.y + 2);
      }
      // baslinje
      ctx.strokeStyle = axis; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(r.x, Math.round(r.y + r.h) + 0.5); ctx.lineTo(r.x + r.w, Math.round(r.y + r.h) + 0.5); ctx.stroke();
    });

    // x-axel: månadsetiketter
    const last = this.rects[this.rects.length - 1];
    ctx.fillStyle = ink2; ctx.textAlign = "center"; ctx.textBaseline = "top";
    let prevM = null, lastX = -1e9;
    const showYear = n > 260;
    this.opts.dates.forEach((d, i) => {
      const m = d.slice(0, 7);
      if (m !== prevM && prevM !== null) {
        const x = this.xOf(i);
        const mm = +d.slice(5, 7) - 1;
        const label = mm === 0 || (showYear && i === 0) ? d.slice(0, 4) : MONTHS[mm];
        const step = showYear ? (mm % 3 === 0) : true;
        if (step && x - lastX > 34) { ctx.fillText(label, x, last.y + last.h + 6); lastX = x; }
      }
      prevM = m;
    });

    // hårkors
    if (this.hover != null) {
      const x = Math.round(this.xOf(this.hover)) + 0.5;
      ctx.strokeStyle = cssVar("--text-secondary"); ctx.lineWidth = 1;
      for (const r of this.rects) { ctx.beginPath(); ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); ctx.stroke(); }
      const surf = cssVar("--surface-1");
      this.opts.panels.forEach((p) => {
        for (const s of p.series) {
          if (s.type !== "line" && s.type !== "area") continue;
          const v = s.values[this.hover];
          if (v == null) continue;
          ctx.beginPath(); ctx.arc(x, p._y(v), 4, 0, Math.PI * 2);
          ctx.fillStyle = s.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = surf; ctx.stroke();
        }
      });
    }
  }

  drawSeries(ctx, s, yOf, bw, r) {
    const n = this.opts.dates.length;
    if (s.type === "line" || s.type === "area") {
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 2; ctx.lineJoin = "round";
      ctx.setLineDash(s.dash || []);
      ctx.beginPath();
      let pen = false, firstX = null, lastX = null;
      for (let i = 0; i < n; i++) {
        const v = s.values[i];
        if (v == null) { pen = false; continue; }
        const x = this.xOf(i), y = yOf(v);
        if (!pen) { ctx.moveTo(x, y); pen = true; if (firstX == null) firstX = x; } else ctx.lineTo(x, y);
        lastX = x;
      }
      ctx.stroke(); ctx.setLineDash([]);
      if (s.type === "area" && firstX != null) {
        ctx.lineTo(lastX, r.y + r.h); ctx.lineTo(firstX, r.y + r.h); ctx.closePath();
        ctx.globalAlpha = 0.12; ctx.fillStyle = s.color; ctx.fill(); ctx.globalAlpha = 1;
      }
    } else if (s.type === "band") {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) { if (s.upper[i] == null) continue; const x = this.xOf(i); started ? ctx.lineTo(x, yOf(s.upper[i])) : ctx.moveTo(x, yOf(s.upper[i])); started = true; }
      for (let i = n - 1; i >= 0; i--) { if (s.lower[i] == null) continue; ctx.lineTo(this.xOf(i), yOf(s.lower[i])); }
      ctx.closePath(); ctx.fillStyle = s.color; ctx.fill();
    } else if (s.type === "bars") {
      const y0 = yOf(0);
      for (let i = 0; i < n; i++) {
        const v = s.values[i];
        if (v == null) continue;
        ctx.fillStyle = s.colors ? s.colors(i) : s.color;
        const y = yOf(v);
        ctx.fillRect(this.xOf(i) - bw / 2, Math.min(y, y0), bw, Math.max(1, Math.abs(y0 - y)));
      }
    } else if (s.type === "candles") {
      const up = cssVar("--up"), dn = cssVar("--down");
      for (let i = 0; i < n; i++) {
        if (s.c[i] == null) continue;
        const x = this.xOf(i), isUp = s.c[i] >= s.o[i];
        ctx.strokeStyle = ctx.fillStyle = isUp ? up : dn;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, yOf(s.h[i])); ctx.lineTo(Math.round(x) + 0.5, yOf(s.l[i])); ctx.stroke();
        const yo = yOf(s.o[i]), yc = yOf(s.c[i]);
        ctx.fillRect(x - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo)));
      }
    }
  }

  onMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const r0 = this.rects?.[0];
    if (!r0) return;
    const n = this.opts.dates.length;
    const i = Math.max(0, Math.min(n - 1, Math.floor(((x - r0.x) / r0.w) * n)));
    this.hover = i;
    this.draw();
    const html = this.opts.tooltipFormat ? this.opts.tooltipFormat(i) : this.defaultTip(i);
    this.tip.innerHTML = html;
    this.tip.hidden = false;
    const tw = this.tip.offsetWidth;
    const px = this.xOf(i);
    this.tip.style.left = (px + 14 + tw > this.W ? px - tw - 14 : px + 14) + "px";
    this.tip.style.top = (this.legend.hidden ? 0 : this.legend.offsetHeight) + 8 + "px";
  }

  defaultTip(i) {
    const rows = [];
    for (const p of this.opts.panels) for (const s of p.series) {
      if (!s.name || s.tooltip === false) continue;
      const f = p.yFormat || fmtAxis;
      let v;
      if (s.type === "candles") v = `Ö ${f(s.o[i])} H ${f(s.h[i])} L ${f(s.l[i])} S ${f(s.c[i])}`;
      else if (s.type === "band") v = s.upper[i] == null ? "–" : `${f(s.lower[i])} – ${f(s.upper[i])}`;
      else v = s.values[i] == null ? "–" : f(s.values[i]);
      const sw = s.type === "line" || s.type === "area" ? `<span class="sw sw-line" style="border-color:${s.color}"></span>` : `<span class="sw sw-box" style="background:${s.swatch || s.color}"></span>`;
      rows.push(`<div class="tr">${sw}<span>${s.name}</span><b>${v}</b></div>`);
    }
    return `<div class="th">${fmtDate(this.opts.dates[i])}</div>${rows.join("")}`;
  }
}

export function fmtAxis(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + " M";
  if (a >= 1e4) return (v / 1e3).toLocaleString("sv-SE", { maximumFractionDigits: 0 }) + " k";
  if (a >= 100) return v.toLocaleString("sv-SE", { maximumFractionDigits: 0 });
  if (a >= 1) return v.toLocaleString("sv-SE", { maximumFractionDigits: 2 });
  return v.toLocaleString("sv-SE", { maximumFractionDigits: 4 });
}

export function fmtDate(d) {
  const [y, m, dd] = d.split("-");
  return `${+dd} ${MONTHS[+m - 1]} ${y}`;
}

// Liten sparkline (SVG-sträng) för tabeller.
export function sparkline(values, w = 90, h = 24) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v);
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((x - lo) / (hi - lo || 1)) * (h - 4)).toFixed(1)}`);
  const up = v[v.length - 1] >= v[0];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="var(${up ? "--up" : "--down"})" stroke-width="1.5" points="${pts.join(" ")}"/></svg>`;
}
