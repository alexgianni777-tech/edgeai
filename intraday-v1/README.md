# AG Invest Intraday Bot — research V1 (not live trading)

Research branch only. This does not call RoboMarkets, place orders, use an API token or alter the existing EdgeAI app.

## Hypotheses to test (do not assume 5% daily returns)
- A: Up to 10 completed trades/day, +1.0% share-price target, -0.5% stop, position = 100% of available equity.
- B: Up to 20 completed trades/day, +0.5% share-price target, -0.5% stop, position = 50% of available equity.
- Both have a daily **notional-turnover cap = 10x start-of-day equity**, maximum -2% equity drawdown before new trades are blocked, and no leverage.
- Base simulation: SEK 5,000 and **25 bps round trip** (adjust to actual broker costs; includes assumed spread and slippage). Stop gaps can lose more than stated loss thresholds.
- Max 1 open position at a time; every position is closed intraday.
- Candidate selection: liquid Stockholm stock with strongest **ATR / price**, only after a bullish 10-bar breakout and EMA20 > EMA50. Entries occur on *next bar open*, never on signal bar. Same-bar stop and profit target => conservative stop first.
- Compare positive expectancy, drawdown, daily consistency, turnover, and cost sensitivity. No minimum number of trades/day.

## Input data required
A legally obtained, quality-checked historical **5-minute** OHLCV CSV, covering multiple liquid equities and an adequate number of separate market regimes. Timezone must be unambiguous (ISO8601 offset or Z). The entire dataset uses ONE format:

\`\`\`csv
timestamp,symbol,open,high,low,close,volume
2026-11-27T08:00:00Z,INVE-B.ST,300,300.2,299.8,300.1,42000
\`\`\`

The CSV line is a **format example only**, not real historical market data. Rows must be accurate, ascending after sorting, and in 5-minute intervals. Incomplete dates (fewer than 90 bars, missing open or close, or >10 minute gaps) are excluded. This is a retrospective data-quality filter, not information available to the trading strategy at the time. All example prices and volume values are fictitious.

## Run
\`\`\`bash
node intraday-v1/tests.js
node intraday-v1/backtest.js --csv path/to/historical_5m.csv --capital 5000 --cost-bps 25
\`\`\`

To save trade logs, add \`--log-dir\` pointing to an existing directory. Run 15/25/35 bps cost scenarios and compare out-of-sample periods.

## Research integrity and limitations
- **No backtest performance has yet been established.** Do not treat the compound-growth scenarios in chat as a forecast or proven performance.
- An accurate data provider and data license for 5-minute intraday history are still required. The existing EdgeAI Yahoo loader uses **daily** bars and cannot validate the proposed intraday edge.
- Broker account eligibility, instrument availability, actual spreads, shorting and API order semantics remain to be verified via an authorized demo account. RoboMarkets' advertised 2x does not mean 10x leverage is available.
- This V1 uses completed 5-minute candles, no tick/order-book history, and stylized fills. Opening auction, intrabar path, partial fills, halts, trailing behavior, financing, taxes and capacity are not modeled.
- EMA/ATR are warmed using prior candles, but a more complete version must ensure data quality across corporate actions and compare ticker constituents on historical membership dates.
- A robust go/no-go requires out-of-sample, walk-forward, realistic costs, >=500 completed historical trades **if available**, followed by demo execution. Never optimize parameters on the holdout sample.

## Next technical milestones
1. Acquire and audit intraday market data and historical corporate actions.
2. Execute backtest with cost sensitivity, save transparent per-trade logs, independently rerun.
3. Implement walk-forward periods, separate volatility regimes and robustness checks.
4. Only after validation, integrate read-only demo quotes and a manual order confirmation or authorized broker paper API adapter.
