# Portföljförvaltaren

En statisk webbapp (GitHub Pages) för att förvalta en aktieportfölj på 3 000 000 kr
med teknisk analys, förvaltningsförslag och trendbevakning.

## Funktioner

- **Översikt** – portföljvärde, avkastning, dagsförändring, kassa, marknadsbredd,
  utveckling mot OMXS30, larm (trailing stops, kurslarm, tekniska händelser) och fördelning per innehav/sektor.
- **Innehav** – GAV, orealiserat resultat, vikt, trailing stop och signal per aktie.
  Registrera köp/sälj (med courtage och valutaomräkning), exportera/importera portföljen som JSON.
- **Förvaltning** – regelbaserad strategi (trendföljande momentum med riskstyrning) som
  föreslår konkreta order. Ett backtest kör samma regler på historiken och jämför med index.
- **Teknisk analys** – candlesticks/linje, SMA20/50/200, Bollingerband, volym, RSI, MACD,
  ADX, ATR, volatilitet, beta, stöd/motstånd, händelser och kurslarm.
- **Trender** – sorterbar screener (1 d – 1 år, RSI, ADX, trendstatus, signal),
  sektortrender och alla signaler de senaste 10 handelsdagarna.
- **Nyheter** – rubriker per aktie från Yahoo Finance RSS.

## Data

`scripts/fetch_market_data.py` hämtar 2 års dagsdata och nyheter och skriver
`portfolj/data/market.json`. GitHub Action-flödet `.github/workflows/market-data.yml`
kör skriptet varje vardag efter börsens stängning (och kan startas manuellt under *Actions*).

**Datakälla:** Yahoo Finance spärrar anrop från GitHub Actions (HTTP 429), därför används
[EODHD](https://eodhd.com) när repot har hemligheten `EODHD_API_KEY`
(*Settings → Secrets and variables → Actions → New repository secret*).
En körning kostar ungefär 190 API-anrop (1 per kursserie, 5 per nyhetsuppslag), vilket kräver ett
betalt EODHD-abonnemang som täcker EOD-data och nyheter – gratisnivån räcker inte.
Utan nyckel används Yahoo, vilket brukar fungera om skriptet körs på en egen dator.

Tills `market.json` finns visar appen **simulerade demokurser** (markerat med DEMO).

Bevakningslistan ändras i `portfolj/data/universe.json` (Yahoo-symboler, t.ex. `VOLV-B.ST`, `AAPL`).
EODHD-koden härleds automatiskt (`AAPL` → `AAPL.US`, `USDSEK=X` → `USDSEK.FOREX`);
avvikande koder anges i fältet `eodhd`. Valutor som aktierna använder måste finnas under `fx`.

## Strategin i korthet

Varje aktie får en teknisk poäng (−100…100): trend 35 %, momentum 35 %, MACD 15 %, RSI 15 %.
Köp kräver poäng ≥ 20 och kurs över SMA200. Upp till 12 innehav viktas med inverterad
volatilitet, max 10 % per aktie och 35 % per sektor, 5 % i kassa. Sälj vid poäng < 0, fall under
SMA200 eller utlöst trailing stop (högsta stängning sedan köp − 3 × ATR). Alla parametrar kan ändras.

Portföljen sparas i webbläsarens localStorage. Appen skickar inga order till någon mäklare
och är inte finansiell rådgivning.
