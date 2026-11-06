<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Strategy logic lives in pure functions in src/lib/engine.ts (tested in src/test/engine.test.ts); UI only renders its output — keeps rules testable.
- Dhan API calls go through the dhanCall server function with user-supplied credentials from browser storage — avoids CORS and keeps calls server-side.
- Demo mode uses the deterministic simulator in src/lib/sim.ts — app works without a token.
- Trade journal persists in browser localStorage — no backend enabled yet.
- Instrument-specific thresholds (wall zone, SL buffer, risk limits, Dhan segments) live in src/lib/instruments.ts and are passed into the engine — one engine serves Crude and Nifty.
- Chart-pattern and Fibonacci detection lives in pure functions in src/lib/patterns.ts (tested in src/test/patterns.test.ts) and feeds the engine as the PATTERN_FIB_BREAKOUT setup — keeps pattern rules testable.
