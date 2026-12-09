# AG Invest – Core v2.8 · market scope
Effective owner decision 2026-12-09. Supersedes only the OMXS30-only market restriction in v2.6/v2.7. Existing risk controls, historical records, board approval, no automatic orders and no paid Replit changes remain in force.

## Active research scope
- OMXS30 constituents and OMXS30 index: existing Swedish screening and membership validation remain unchanged.
- Nasdaq 100 cash index (^NDX), not automatic inclusion of US individual equities.
- Initial commodities: silver (SI=F), gold (GC=F), copper (HG=F), Brent (BZ=F), WTI (CL=F), natural gas (NG=F). These Yahoo symbols are futures proxies, not spot quotations or execution instruments; independently confirm symbol, contract, expiry, roll, basis and current quote.

## Research implementation
Run `npm run research:cross-asset` in EdgeAI with dependencies installed and Yahoo access. Separate daily WATCH-only module; excludes current UTC-date bars conservatively, flags unavailable/insufficient/stale data, reports date, price, momentum (21/63/126 sessions), RSI, ATR, Bollinger and prior 20-bar range. No automatic entry, no equity earnings filter or volume assumptions applied to index/commodity proxies. Age threshold is a coarse warning, NOT exchange-calendar validation. Separate market calendars, roll-adjusted backtests, realistic costs and live validation required before promotion to trade signals. `npm run test:cross-asset` runs offline synthetic checks.

## Risk and release
No change to the prior account-risk cap, manual board veto, product checks or risk sizing. No automatic extension of the OMXS30-specific 8x instrument mandate to new markets. Compare spot vs futures, FX, liquidity, gap and roll risk; verify actual instrument separately. No proven edge or release claim until out-of-sample tests, feed and session verification pass. Existing OMXS30 production jobs, Telegram and Asset Screen interface stay unchanged until separately integrated/tested.
