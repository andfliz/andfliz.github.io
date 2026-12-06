#!/usr/bin/env python3
"""Hämtar kurshistorik och nyheter för portföljappen.

Läser portfolj/data/universe.json och skriver portfolj/data/market.json.
Körs av GitHub Actions (se .github/workflows/market-data.yml) men går
också att köra lokalt:  python3 scripts/fetch_market_data.py

Datakälla: EODHD om miljövariabeln EODHD_API_KEY är satt, annars Yahoo
Finance (som spärrar anrop från GitHub Actions men brukar fungera lokalt).

Endast standardbiblioteket används. Om en symbol inte går att hämta
behålls tidigare data för den från befintlig market.json.
"""
from __future__ import annotations

import datetime as dt
import email.utils
import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "portfolj" / "data"
UNIVERSE = DATA_DIR / "universe.json"
OUTPUT = DATA_DIR / "market.json"

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
CHART_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]
RANGE = "2y"
NEWS_PER_SYMBOL = 6


class YahooSession:
    """Yahoo kräver en sessionscookie och en crumb-token; utan dem svarar
    API:et ofta 429 Too Many Requests."""

    def __init__(self) -> None:
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.crumb: str | None = None

    def get(self, url: str, timeout: int = 20) -> bytes:
        req = urllib.request.Request(url, headers={
            "User-Agent": UA,
            "Accept": "application/json,text/html,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
        })
        with self.opener.open(req, timeout=timeout) as resp:
            return resp.read()

    def login(self) -> None:
        self.jar.clear()
        self.crumb = None
        for url in ("https://fc.yahoo.com/", "https://finance.yahoo.com/"):
            try:
                self.get(url, timeout=15)
            except urllib.error.HTTPError:
                pass  # fc.yahoo.com svarar 404 men sätter cookien
            except Exception as exc:  # noqa: BLE001
                print(f"  (cookie {url}: {exc})", file=sys.stderr)
            if len(self.jar):
                break
        for host in CHART_HOSTS:
            try:
                crumb = self.get(f"https://{host}/v1/test/getcrumb", timeout=15).decode().strip()
                if crumb and "<" not in crumb and len(crumb) < 40:
                    self.crumb = crumb
                    break
            except Exception as exc:  # noqa: BLE001
                print(f"  (crumb {host}: {exc})", file=sys.stderr)
        print(f"Yahoo-session: {len(self.jar)} cookies, crumb {'OK' if self.crumb else 'saknas'}")


SESSION = YahooSession()


def http_get(url: str, timeout: int = 20) -> bytes:
    return SESSION.get(url, timeout)


def fetch_chart(symbol: str) -> dict | None:
    q = urllib.parse.quote(symbol)
    err: Exception | None = None
    for attempt in range(3):
        for host in CHART_HOSTS:
            url = f"https://{host}/v8/finance/chart/{q}?range={RANGE}&interval=1d&includeAdjustedClose=true"
            if SESSION.crumb:
                url += "&crumb=" + urllib.parse.quote(SESSION.crumb)
            try:
                payload = json.loads(http_get(url))
                result = payload["chart"]["result"][0]
                return parse_chart(result)
            except urllib.error.HTTPError as exc:
                err = exc
                if exc.code == 404:
                    break
                if exc.code in (401, 429) and attempt == 0:
                    SESSION.login()
            except Exception as exc:  # noqa: BLE001
                err = exc
        time.sleep(3 * (attempt + 1))
    print(f"  ! {symbol}: kunde inte hämtas ({err})", file=sys.stderr)
    return None


def rnd(x: float) -> float:
    ax = abs(x)
    digits = 2 if ax >= 100 else 3 if ax >= 1 else 5
    return round(x, digits)


def parse_chart(result: dict) -> dict | None:
    meta = result.get("meta", {})
    ts = result.get("timestamp") or []
    quote = (result.get("indicators", {}).get("quote") or [{}])[0]
    gmtoffset = meta.get("gmtoffset", 0)
    rows = []
    for i, t in enumerate(ts):
        c = quote.get("close", [None])[i]
        if c is None:
            continue
        o = quote.get("open", [None])[i] or c
        h = quote.get("high", [None])[i] or max(o, c)
        l = quote.get("low", [None])[i] or min(o, c)
        v = quote.get("volume", [None])[i] or 0
        day = dt.datetime.fromtimestamp(t + gmtoffset, dt.timezone.utc).strftime("%Y-%m-%d")
        rows.append((day, o, h, l, c, v))
    # Ta bort dubbletter (Yahoo levererar ibland dagens rad två gånger)
    dedup: dict[str, tuple] = {}
    for r in rows:
        dedup[r[0]] = r
    rows = [dedup[k] for k in sorted(dedup)]
    if len(rows) < 30:
        return None

    return {
        "currency": meta.get("currency"),
        "exchange": meta.get("exchangeName"),
        "longName": meta.get("longName") or meta.get("shortName"),
        "t": [r[0] for r in rows],
        "o": [rnd(r[1]) for r in rows],
        "h": [rnd(r[2]) for r in rows],
        "l": [rnd(r[3]) for r in rows],
        "c": [rnd(r[4]) for r in rows],
        "v": [int(r[5]) for r in rows],
    }


def fetch_news(symbol: str) -> list[dict]:
    q = urllib.parse.quote(symbol)
    url = f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={q}&region=US&lang=en-US"
    try:
        root = ET.fromstring(http_get(url, timeout=15))
    except Exception as exc:  # noqa: BLE001
        print(f"  ! nyheter {symbol}: {exc}", file=sys.stderr)
        return []
    items = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        pub = item.findtext("pubDate")
        date = None
        if pub:
            try:
                date = email.utils.parsedate_to_datetime(pub).astimezone(dt.timezone.utc).isoformat()
            except Exception:  # noqa: BLE001
                date = None
        if title and link.startswith("http"):
            items.append({"title": title, "link": link, "date": date})
        if len(items) >= NEWS_PER_SYMBOL:
            break
    return items


# ---------- EODHD (eodhd.com) ----------
# Används när miljövariabeln EODHD_API_KEY är satt (GitHub-hemlighet i Actions).
EODHD_KEY = os.environ.get("EODHD_API_KEY", "").strip()


def eodhd_symbol(entry: dict) -> str:
    """Yahoo-symbol → EODHD-symbol. Kan överstyras med fältet "eodhd" i universe.json."""
    if entry.get("eodhd"):
        return entry["eodhd"]
    sym = entry["symbol"]
    if sym.endswith("=X"):
        return sym[:-2] + ".FOREX"
    if "." in sym:
        return sym  # t.ex. VOLV-B.ST, ASML.AS, NOVO-B.CO har samma börskod
    return sym + ".US"


def eodhd_get(path: str, params: dict) -> object:
    q = urllib.parse.urlencode({**params, "api_token": EODHD_KEY, "fmt": "json"})
    req = urllib.request.Request(f"https://eodhd.com/api/{path}?{q}", headers={"User-Agent": "portfolj-fetch/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())


def fetch_chart_eodhd(entry: dict) -> dict | None:
    code = eodhd_symbol(entry)
    start = (dt.date.today() - dt.timedelta(days=740)).isoformat()
    err: Exception | None = None
    for attempt in range(3):
        try:
            rows = eodhd_get(f"eod/{urllib.parse.quote(code)}", {"from": start, "period": "d"})
            break
        except urllib.error.HTTPError as exc:
            err = exc
            if exc.code in (401, 402, 403, 404):
                rows = None
                break
            time.sleep(3 * (attempt + 1))
        except Exception as exc:  # noqa: BLE001
            err = exc
            time.sleep(3 * (attempt + 1))
    else:
        rows = None
    if not isinstance(rows, list) or len(rows) < 30:
        print(f"  ! {entry['symbol']} ({code}): kunde inte hämtas ({err or 'för lite data'})", file=sys.stderr)
        return None
    rows = [r for r in rows if r.get("close") is not None]
    # Justera för split/utdelning med adjusted_close så att indikatorerna blir rätt
    out = {"t": [], "o": [], "h": [], "l": [], "c": [], "v": []}
    for r in rows:
        c = float(r["close"])
        f = float(r.get("adjusted_close") or c) / c if c else 1.0
        o = float(r.get("open") or c)
        out["t"].append(r["date"][:10])
        out["o"].append(rnd(o * f))
        out["h"].append(rnd(float(r.get("high") or max(o, c)) * f))
        out["l"].append(rnd(float(r.get("low") or min(o, c)) * f))
        out["c"].append(rnd(c * f))
        out["v"].append(int(r.get("volume") or 0))
    return {"currency": None, "exchange": code.rsplit(".", 1)[-1], "longName": None, **out}


def fetch_news_eodhd(entry: dict) -> list[dict]:
    try:
        items = eodhd_get("news", {"s": eodhd_symbol(entry), "limit": NEWS_PER_SYMBOL, "offset": 0})
    except Exception as exc:  # noqa: BLE001
        print(f"  ! nyheter {entry['symbol']}: {exc}", file=sys.stderr)
        return []
    out = []
    for n in items if isinstance(items, list) else []:
        title, link = (n.get("title") or "").strip(), (n.get("link") or "").strip()
        if title and link.startswith("http"):
            out.append({"title": title, "link": link, "date": n.get("date")})
    return out[:NEWS_PER_SYMBOL]


def main() -> int:
    universe = json.loads(UNIVERSE.read_text(encoding="utf-8"))
    previous = {}
    if OUTPUT.exists():
        try:
            previous = json.loads(OUTPUT.read_text(encoding="utf-8")).get("symbols", {})
        except Exception:  # noqa: BLE001
            previous = {}

    entries = []
    b = universe["benchmark"]
    entries.append({**b, "type": "index"})
    for f in universe.get("fx", []):
        entries.append({**f, "type": "fx", "name": f["symbol"]})
    for s in universe["stocks"]:
        entries.append({**s, "type": "stock"})

    use_eodhd = bool(EODHD_KEY)
    print(f"Datakälla: {'EODHD' if use_eodhd else 'Yahoo Finance'}")
    if not use_eodhd:
        SESSION.login()
    symbols = {}
    ok = 0
    failed_in_row = 0
    for e in entries:
        if ok == 0 and failed_in_row >= 4:
            print("De första symbolerna misslyckades – källan spärrar anropen eller nyckeln är ogiltig. Avbryter.", file=sys.stderr)
            break
        sym = e["symbol"]
        print(f"Hämtar {sym} …")
        data = fetch_chart_eodhd(e) if use_eodhd else fetch_chart(sym)
        failed_in_row = 0 if data else failed_in_row + 1
        if data is None and sym in previous:
            data = {k: previous[sym].get(k) for k in ("currency", "exchange", "longName", "t", "o", "h", "l", "c", "v")}
            data["stale"] = True
        if data is None:
            continue
        ok += 0 if data.get("stale") else 1
        rec = {
            "name": e.get("name") or data.get("longName") or sym,
            "longName": data.get("longName"),
            "type": e["type"],
            "sector": e.get("sector"),
            "currency": "SEK" if e["type"] == "fx" else data.get("currency") or e.get("currency") or "SEK",
            "exchange": data.get("exchange"),
            **{k: data[k] for k in ("t", "o", "h", "l", "c", "v")},
        }
        if data.get("stale"):
            rec["stale"] = True
        if e["type"] == "stock":
            news = fetch_news_eodhd(e) if use_eodhd else fetch_news(sym)
            rec["news"] = news or previous.get(sym, {}).get("news", [])
        symbols[sym] = rec
        time.sleep(0.4)

    if ok == 0:
        print("Ingen symbol kunde hämtas – market.json lämnas orörd.", file=sys.stderr)
        return 1

    out = {
        "generated": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "source": "EODHD (dagsdata)" if use_eodhd else "Yahoo Finance (dagsdata, fördröjd)",
        "benchmark": b["symbol"],
        "symbols": symbols,
    }
    OUTPUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Klart: {ok}/{len(entries)} symboler uppdaterade → {OUTPUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
