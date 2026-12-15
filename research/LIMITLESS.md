# Operation Limitless v1 — 2026-12-15
Status: RESEARCH_ONLY. No promotion or live trade instructions.

Active strategy universe: OMXS30 (per public/data.json strategyScope, decision 2026-12-15). Nasdaq 100 and commodities: research/watch only. No leverage inside model. No Replit.

## Existing strategies
From public/data.json at ec7fb08d751f2e73a76e9dc329278a2f8fc3c6a3, Swedish OOS through 2026-12-14; independently recomputed closed unique v3 ledger results (quoted OHLC, gap-aware-v1, signalId deduplication). Ledger R as stored, not actual broker fills; do not subtract costs a second time without confirming R semantics.

| Strategy | OOS n | OOS PF | OOS mean R | v3 n | v3 mean R | Decision |
|---|---:|---:|---:|---:|---:|---|
| Bollinger reversion | 129 | 1.14 | 0.08 | 10 | -0.330 | research only |
| Breakout | 153 | 1.04 | 0.02 | 13 | -1.262 | freeze existing variant |
| Trend pullback | 217 | 0.99 | 0.00 | 40 | -0.449 | freeze existing variant |
| Momentum flag | 52 | 0.73 | -0.13 | 0 | n/a | archive from active candidates |
| Burry short | 83 | 0.46 | -0.32 | 43 | -0.385 | archive from active candidates |
| Big Short | 155 | 0.33 | -0.41 | 77 | -0.097 | archive from active candidates |

Older ledger rows are incompatible. Do not mix versions. Negative results do not prove all variants of a strategy family fail. Decisions above are research registry decisions only, not modifications to main.

## Intraday experiment
Four frozen hypotheses: BB_REENTRY, BB_RANGE, MACD_CROSS, MACD_TREND. See limitless-5m.cjs. Identical 1.2 ATR stop, 1.5R target, 12-bar time limit, session exit, next-bar open, adverse gap model, conservative stop-first, cost scenarios 10/25/50 bps. No parameter tuning on holdout. Session OHLCV input required; reject incomplete or irregular sessions. Daily indicators are not substitutes for five-minute data. The 5m experiment is intraday and separate from the five-session swing mandate.

## Promotion proposal (not proof)
1. Use point-in-time OMXS30 membership and quoted OHLCV, verified exchange sessions, corporate actions, spreads and short availability. Record source and coverage.
2. Freeze parameters and costs before a chronological development / untouched holdout split; subsequent walk-forward blocks must not overlap. Correct for four tested hypotheses plus future variants.
3. At least 200 OOS trades across at least 3 independent date blocks and sufficient unique sessions; cluster uncertainty by session, not individual trade. Positive cost-adjusted expectancy with lower confidence bound above zero, PF >= 1.3, and positive net expectancy in stressed costs. These thresholds are proposed minimum gates, not guarantees; assess drawdown, concentrated symbols and regime stability.
4. Paper-trade at least 50 forward signals with realistic fills; independent portfolio-level simulation and realistic instrument costs required before any live approval. The existing stricter production gate is unchanged.
5. Freeze failed variants, retain evidence for audit. No automatic optimization or promotion; no signal is a valid result.

## Verification
Six synthetic checks executed on function definitions: long/short stop-first, adverse gap, conservative target gap, flat no-signal, malformed timestamp rejection. Real five-minute history not obtained or tested. Input completeness/calendar, delistings, portfolio correlation, market impact and short borrow are not verified by this prototype. It is not connected to production or the website.
