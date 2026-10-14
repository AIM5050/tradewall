# Tradewall

Build an MCX Crude Oil 5-minute trade recommendation system and live monitoring dashboard.

1. Dhan API Integration:
- Connect to DhanHQ API v2 (https://api.dhan.co/v2/) using Client ID and 24-hour Access Token.
- Target MCX Crude Oil (segment MCX_COMM, symbol CRUDEOIL futures and active option chain). Include automatic scrip master lookup or fallback scrip ID configuration for current near-month MCX Crude futures and options.
- Support real-time / polling updates (price, option chain OI, CVD, 5m OHLC candles) and provide a rich demo/simulation mode pre-loaded with realistic MCX Crude data so the app works immediately even before the user inputs their daily Dhan token.

2. 3-Tier Strategy Engine (Solving rule conflict paralysis):
- Tier 1 (Macro Bias): Daily Net GEX, Call/Put Walls, Max Pain, and OI shift (e.g. Put addition vs Call addition).
- Tier 2 (Location Filter): Trade candidate zone only when price is within ±20 points of a major Wall or inside a 15m Fair Value Gap (FVG).
- Tier 3 (5m Execution Trigger): 5-minute CHoCH (Change of Character) or BOS aligned with bias, confirmed by CVD slope.
- Produces clear trade cards: Direction (BUY/SELL), Entry price, Structural Stop Loss (tight pivot low/high), Target 1 (1:1.5 R:R / nearest FVG), Target 2 (Max Pain / opposing Wall).

3. Active Trade Evolution & 5-Minute Candle Commentary:
- Once a trade is triggered and entered, actively monitor every 5-minute candle in real time.
- Provide contextual updates on evolving candles (e.g., 'Minor red candle into 5m FVG — structural SL holds at 8963, stay in trade', 'Consolidation above entry — bullish CVD sustained', 'Approaching Target 1 — protect profits').
- Live alerts and visual trade progress bar (Entry, Current Price, Trailing/Structural SL, Targets).

4. Performance & Trade Journal Analytics:
- Record every suggested trade automatically in a database/history log.
- Track trade outcome: Win / Loss / Breakeven, points gained/lost, R:R achieved, holding duration, and setup type.
- Analytics dashboard: Win rate %, Profit Factor, total points captured, equity curve, and detailed post-trade autopsy notes.

5. Clean, Professional Trading Desk UI:
- Modern dark-themed terminal UI with live 5m chart showing Walls, FVGs, swing points, and CVD indicator.
- Wall map & GEX profile widget.
- Active trade monitor widget with real-time status banner.
- Settings modal for Dhan credentials (Client ID, Access Token) with connection status indicator and auto-refresh countdown.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://tradewall.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/cfe371a9-0422-45fd-82a9-2aa06ad2413f).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
