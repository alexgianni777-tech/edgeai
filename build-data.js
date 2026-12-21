// build-data.js — bygger public/data.json som hemsidan läser.
// Förfinad: ÄKTA walk-forward-validering per marknad, walk-forward-valda
// parametrar för screeningen, och ett VÄXANDE track record-ledger som
// resolvar gamla signaler och loggar nya för varje körning.
//
//   node build-data.js          -> RIKTIG data (Yahoo) — kör på din maskin
//   node build-data.js --demo   -> syntetisk demodata (funkar var som helst)

const weekly = require("./weekly-evidence");
const fs = require("fs");
const path = require("path");
const { genSynthetic } = require("./data");
const { validateUniverse } = require("./universe-validation");
const { metrics } = require("./metrics");
const { monteCarlo } = require("./montecarlo");
const { screen } = require("./screener");
const { buildCohorts, maxConcurrentTrades, realizedDrawdownR } = require("./portfolio-risk");
const { dailyExit, roundTripCostR } = require("./fill-model");
const { eliteGate } = require("./elite-gate");
const { holdsOosEvidence } = require("./base-evidence-gate");
const { scoreSentiment, buildIdeaRadar } = require("./market-psychology");
const { assessMarketTrend, assessDirection } = require("./trend-regime");
const { createHistoricalSentiment, compareSentiment } = require("./sentiment-study");
const { refreshLagging, latestAllowedDate } = require("./data-freshness");
const { previousVerifiedMarket, publicationStatus, completedWeekday } = require("./publication-policy");
const { legacyVotedParams, uniqueParamSets } = require("./proposal-params");

const demo = process.argv.includes("--demo");
const ACCOUNT = 100000, RISK = 0.01;
const round = (x, d = 2) => +(+x).toFixed(d);
const pfOut = x => Number.isFinite(x) ? round(x) : (x === Infinity ? 99 : 0);
const median = arr => { if (!arr.length) return null; const a = arr.slice().sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const percentile = (arr, p) => {
  if (!arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y);
  const idx = (a.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (idx - lo);
};
function executionDriftStats(trades = []) {
  const gaps = trades
    .filter(t => Number(t.signalRef) > 0 && Number.isFinite(Number(t.entryPrice)))
    .map(t => ((Number(t.entryPrice) - Number(t.signalRef)) / Number(t.signalRef)) * 100);
  const abs = gaps.map(Math.abs);
  return {
    n: gaps.length,
    medianGapPct: round(median(gaps) ?? 0, 2),
    medianAbsGapPct: round(median(abs) ?? 0, 2),
    p90AbsGapPct: round(percentile(abs, 0.90) ?? 0, 2),
  };
}
const sizeFor = (e, s) => (Math.abs(e - s) > 0 ? Math.floor((ACCOUNT * RISK) / Math.abs(e - s)) : 0);
const dateKey = t => {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

// Publish only after every ticker and index has the same latest completed
// market session. The index itself defines the session date, so exchange
// holidays do not look like missing data.
function assertCompleteDailyBars(key, tickers, universe, indexSymbol, indexBars, at = new Date()) {
  const allowed = latestAllowedDate(key, at);
  const dateOf = bars => {
    const last = bars && bars[bars.length - 1];
    return last ? dateKey(last.t) : null;
  };

  const indexDate = dateOf(indexBars);
  if (!indexDate) throw new Error(`[DATA_NOT_READY] ${key} saknar indexdata för ${indexSymbol}`);
  if (indexDate > allowed) throw new Error(`[DATA_NOT_READY] ${key} index innehåller en ofullständig framtida/session-bar ${indexDate}`);

  // Freshness must be strict on normal weekdays. A Tuesday morning must
  // never republish Friday's data when Monday was an ordinary trading day.
  // Weekend fallback is allowed because latestAllowedDate() is calendar-based:
  // Monday morning may legitimately use Friday's completed session.
  const allowedDay = new Date(`${allowed}T00:00:00Z`).getUTCDay();
  const maxAgeDays = allowedDay === 0 ? 2 : allowedDay === 6 ? 1 : 0;
  const ageDays = Math.floor((Date.parse(allowed) - Date.parse(indexDate)) / 86400000);
  if (ageDays > maxAgeDays) {
    throw new Error(
      `[DATA_NOT_READY] ${key} senaste verifierade session ${indexDate}; förväntar senaste avslutade handelsdag kring ${allowed}. Publicering stoppad tills färsk data finns.`
    );
  }

  const mismatches = [];
  for (const ticker of tickers) {
    const actual = dateOf(universe[ticker]);
    if (actual !== indexDate) mismatches.push(`${ticker}=${actual || "saknas"}`);
  }
  if (mismatches.length) {
    throw new Error(
      `[DATA_NOT_READY] ${key} kräver samma avslutade session som index (${indexDate}), ` +
      `men ${mismatches.length} symboler avviker: ${mismatches.slice(0, 12).join(", ")}`
    );
  }

  console.log(`  [${key}] verifierade dagskurser för ${indexDate} (${tickers.length} aktier + index)`);
  return indexDate;
}

// ---- Marknadsregim: handla bara när indexet självt trendar (close > SMA200) ----
function sma(vals, p) {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= p) sum -= vals[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}
function regimeFrom(indexBars, period = 200) {
  const closes = indexBars.map(b => b.close);
  const ma = sma(closes, period);
  const map = {};
  indexBars.forEach((b, i) => { const k = dateKey(b.t); if (k) map[k] = ma[i] == null ? true : b.close > ma[i]; });
  const last = indexBars.length - 1;
  const on = ma[last] == null ? true : closes[last] > ma[last];
  return { map, on };
}

// ---- Point-in-time relative strength for OOS validation ----
function historicalRsRank(universe, ticker, at, cache) {
  const day = dateKey(at);
  if (!day) return null;
  if (!cache.has(day)) {
    const rets = [];
    for (const [tk, bars] of Object.entries(universe)) {
      const idx = bars.findIndex(b => dateKey(b.t) === day);
      if (idx >= 63) {
        const prev = bars[idx - 63]?.close;
        const cur = bars[idx]?.close;
        if (prev > 0 && cur > 0) rets.push([tk, cur / prev - 1]);
      }
    }
    rets.sort((a, b) => a[1] - b[1]);
    const ranks = {};
    rets.forEach(([tk], i) => {
      ranks[tk] = rets.length > 1 ? Math.round((i / (rets.length - 1)) * 100) : 50;
    });
    cache.set(day, ranks);
  }
  return cache.get(day)[ticker] ?? null;
}

// ---- Växande track record-ledger (resolvar öppna, loggar nya) ----
function updateLedger(ledgerPath, universe, setups) {
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(ledgerPath, "utf8")); } catch {}

  // Remove exact historical duplicates without rewriting unique legacy rows.
  const seenLegacy = new Set();
  rows = rows.filter(row => {
    const key = row.signalId || [
      row.ticker, row.setup, row.entry, row.stop, row.target, row.signalT || row.barT
    ].join("|");
    if (seenLegacy.has(key)) return false;
    seenLegacy.add(key);
    return true;
  });

  // Resolve only from bars AFTER the signal close. New v2 rows therefore
  // represent the same "yesterday close -> next-session proposal" shown live.
  for (const row of rows) {
    // Freeze pre-migration dividend-adjusted proposals. Repricing them with
    // quoted candles would retroactively manufacture historical P/L.
    if (row.status !== "open" || row.priceBasis !== "YAHOO_QUOTED_OHLC_V1") continue;
    const bars = universe[row.ticker];
    if (!bars) continue;
    const isShort = row.dir === "short";
    const risk = Math.abs(row.entry - row.stop);
    if (risk <= 0) continue;

    const startT = row.signalT || row.barT;
    const startMs = new Date(startT).getTime();
    if (!Number.isFinite(startMs)) continue;
    const future = bars.filter(b => new Date(b.t).getTime() > startMs);
    const maxBars = Math.max(1, Number(row.maxBars || 20));
    let exit = null, exitBar = null;
    const observed = future.slice(0, maxBars);

    for (const b of observed) {
      const fill = dailyExit(b, isShort ? "short" : "long", row.stop, row.target);
      if (fill) { exit = fill.price; exitBar = b; row.exitReason = fill.reason; break; }
    }

    // Time-stop when the full holding window has elapsed.
    if (exit == null && future.length >= maxBars && observed.length) {
      exitBar = observed[observed.length - 1];
      exit = exitBar.close;
    }

    if (exit != null) {
      const grossR = isShort ? (row.entry - exit) / risk : (exit - row.entry) / risk;
      const costs = roundTripCostR(row.entry, exit, risk, Number(row.costRate || 0));
      row.r = round(grossR - costs);
      row.fillModel = "gap-aware-v1";
      row.status = "closed";
      row.closedAt = String(exitBar?.t || new Date().toISOString());
    }
  }

  // Signal identity is immutable: ticker + setup + actual signal bar.
  // A closed signal can never be re-added just because freshness spans 7 bars.
  const knownSignals = new Set(rows.map(r => r.signalId).filter(Boolean));
  for (const s of setups) {
    const signalT = s.signalT || null;
    const signalDate = signalT ? dateKey(signalT) : null;
    const signalId = [s.ticker, s.setup, signalDate].join("|");
    if (!signalDate || knownSignals.has(signalId)) continue;
    rows.push({
      signalId, ledgerVersion: 3, priceBasis: "YAHOO_QUOTED_OHLC_V1", fillModel: "gap-aware-v1",
      ticker: s.ticker, setup: s.setup, dir: s.dir ?? "long",
      entry: s.entry, stop: s.stop, target: s.target,
      signalT, barT: signalT, maxBars: s.maxBars ?? 20,
      costRate: Number(s.costRate || 0),
      ledgerMode: s.ledgerMode || "published-levels",
      status: "open", loggedAt: new Date().toISOString(), r: null,
    });
    knownSignals.add(signalId);
  }

  fs.writeFileSync(ledgerPath, JSON.stringify(rows, null, 2));
  // Archived v2 price-adjusted observations remain in ledger JSON for audit,
  // but are NOT pooled with v3 executable-price simulated outcomes.
  return rows.filter(r => r.status === "closed" && r.ledgerVersion === 3 && r.priceBasis === "YAHOO_QUOTED_OHLC_V1");
}

async function buildMarket({ key, label, currency, realTickers, demoTickers, demoEdge, demoSeed, indexSymbol, demoIndexSeed }) {
  // universum + index
  let universe = {};
  let indexBars = null;
  if (demo) {
    demoTickers.forEach((tk, i) => {
      let bars = genSynthetic(700, demoSeed + i * 7, demoEdge);
      const target = 45 + ((i * 53 + 17) % 340);
      const scale = target / bars[bars.length - 1].close;
      bars = bars.map(b => ({ t: b.t, open: b.open * scale, high: b.high * scale, low: b.low * scale, close: b.close * scale }));
      universe[tk] = bars;
    });
    indexBars = genSynthetic(700, demoIndexSeed, 1.4); // uppåttrendande "index"
  } else {
    const { loadBars, loadUniverse } = require("./data-live");
    console.log(`  [${label}] hämtar ${realTickers.length} tickers + index ${indexSymbol} ...`);
    universe = await loadUniverse(realTickers, { years: 3 });
    try { indexBars = await loadBars(indexSymbol, { years: 3 }); } catch (e) { console.error("  (index-fel)", e.message); }
  }
  // Yahoo can already include today's *incomplete* candle during market hours.
      // Remove it before both validation and strategy calculations; yesterday's
      // complete bar can still be used if every symbol has it.
      if (!demo) {
        const expected = completedWeekday(key);
        const completedOnly = bars => (bars || []).filter(bar => {
          const date = new Date(bar.t);
          if (Number.isNaN(date.getTime())) throw new Error('Ogiltigt Yahoo-kursdatum för ' + key);
          return date.toISOString().slice(0, 10) <= expected;
        });
        for (const ticker of Object.keys(universe)) universe[ticker] = completedOnly(universe[ticker]);
        indexBars = completedOnly(indexBars);
      }
      // Yahoo sometimes publishes the final index/constituent candle late.
      // Retry ONLY late symbols, then still reject any incomplete market.
      if(!demo){
        const expected=completedWeekday(key);
        const {loadBars}=require("./data-live");
        const result=await refreshLagging({
          universe,indexBars,indexSymbol,expected,
          loadFn:tk=>loadBars(tk,{years:3.01}),
          attempts:2,
          delay:attempt=>new Promise(resolve=>setTimeout(resolve,attempt===0?1000:2000)),
          logger:msg=>console.warn(msg),
        });
        universe=result.universe;
        indexBars=result.indexBars;
        if(result.reloaded)console.log(`  [${key}] Yahoo efterhämtning gav ${result.reloaded} kompletta serier`);
        if(result.stillLagging.length)console.error(
          `  [${key}] DATA_NOT_READY efter försök: ${result.stillLagging.join(", ")}`);
      }
      const dataAsOf = demo ? null : assertCompleteDailyBars(key, realTickers, universe, indexSymbol, indexBars);
  const regime = indexBars && indexBars.length > 200 ? regimeFrom(indexBars) : { map: {}, on: true };

  // 1-3) Validera + screena VARJE strategi för sig (oberoende edge), slå ihop
  const STRATS = [require("./strategy"), require("./strategy-breakout"), require("./strategy-bollinger"), require("./strategy-momentum"), require("./strategy-short"), require("./strategy-big-short")];
  const pooledOOS = [];
  let allSetups = [];
  // ── Relative strength (63d avkastning, percentilrankad över universum) + bredd ──
  const relRets = {};
  let above = 0, total = 0;
  for (const [tk, b] of Object.entries(universe)) {
    const n = b.length;
    if (n > 63) relRets[tk] = b[n - 1].close / b[n - 64].close - 1;
    const c = b.map(x => x.close), ma = sma(c, 200);
    if (n > 0 && ma[n - 1] != null) { total++; if (c[n - 1] > ma[n - 1]) above++; }
  }
  const rsSorted = Object.entries(relRets).sort((a, b) => a[1] - b[1]).map(e => e[0]);
  const rsRank = {};
  rsSorted.forEach((tk, i) => { rsRank[tk] = rsSorted.length > 1 ? Math.round((i / (rsSorted.length - 1)) * 100) : 50; });
  const breadth = total ? Math.round((above / total) * 100) : null;
  // Psychology is computed only on completed, common-date market bars.
  // It is supplemental context, never a hidden look-ahead model or trade approval.
  const psychology = scoreSentiment(indexBars, universe, {asOf:dataAsOf});
  const marketTrendV2 = assessMarketTrend(indexBars, universe, {asOf:dataAsOf,indexSymbol});
  const rsHistoryCache = new Map();

  const stratParams = [];
  for (const strat of STRATS) {
    // Use the exact deployment filters during both IS parameter selection
    // and unseen OOS evaluation. This closes the "optimise one strategy,
    // deploy another" gap without changing the proposal mechanism.
    const isShort = strat.dir === "short";
    const deploymentFilter = t => {
      const signalDay = dateKey(t.signalT || t.t);
      if (!signalDay) return false;
      if (!isShort && regime.map[signalDay] !== true) return false;
      const rank = historicalRsRank(universe, t.ticker, t.signalT || t.t, rsHistoryCache);
      if (rank == null) return false;
      if (isShort) return rank <= (strat.shortRsMax ?? 35);
      if (/momentum/i.test(strat.name)) return rank >= 60;
      return true;
    };
    const v = validateUniverse(universe, strat, {
      calendarDates: indexBars.map(b => b.t),
      tradeFilter: deploymentFilter,
    });
    const legacyParams = legacyVotedParams(universe, strat);
    const filtered = v.oosTrades.slice().sort((a, b) => new Date(a.t) - new Date(b.t));

    const fm = metrics(filtered);
    const filteredWindowMetrics = (v.windows || []).map(w => {
      const trades = filtered.filter(t => {
        const d = dateKey(t.t);
        return d && d >= w.from && d <= w.to;
      });
      return metrics(trades);
    }).filter(x => (x.n ?? 0) > 0);
    const positiveWindows = filteredWindowMetrics.filter(x => (x.expectancy ?? 0) > 0).length;
    const positiveWindowRate = filteredWindowMetrics.length
      ? positiveWindows / filteredWindowMetrics.length
      : 0;
    const stratHolds = holdsOosEvidence(fm, positiveWindowRate);
    const promising =
      !stratHolds &&
      (fm.n ?? 0) >= 20 &&
      (fm.expectancy ?? 0) > 0 &&
      (fm.profitFactor ?? 0) > 1;

    // Pre-registered aspirational 80/3 gate on unseen OOS returns.
    const elite = eliteGate(fm, { ...strat.DEFAULT_PARAMS, ...v.params },
      filteredWindowMetrics.length, positiveWindowRate);
    if (stratHolds) pooledOOS.push(...filtered);
    stratParams.push({
      strat, params: v.params, proposalParams: legacyParams, m: fm, trades: filtered, holds: stratHolds,
      promising, elite, windows: v.windows || [], evaluatedWindows: filteredWindowMetrics.length, positiveWindowRate,
    });

    const winHeld = filtered.filter(t => t.r > 0 && t.held != null).map(t => t.held);
    const typicalDays = median(winHeld) ?? median(filtered.map(t => t.held).filter(h => h != null));

    // Candidate generation is deliberately broader than validation.
    // Legacy voted params run first so hardening cannot silently delete the
    // proposals users already rely on; market-level params may add candidates.
    const proposalSets = uniqueParamSets([
      { source: "legacy-vote", params: legacyParams },
      { source: "market-wf", params: v.params },
    ]);
    const proposalMap = new Map();

    for (const pset of proposalSets) {
      const mergedParams = { ...(strat.DEFAULT_PARAMS || {}), ...(pset.params || {}) };
      const isDeployedParameterSet = JSON.stringify(mergedParams) ===
        JSON.stringify({ ...(strat.DEFAULT_PARAMS || {}), ...(v.params || {}) });
      const researchStatus = isDeployedParameterSet ? weekly.classify(fm, mergedParams.rrTarget) : "UNTESTED_PARAMS";
      const eligible = elite.qualified && isDeployedParameterSet &&
        Number(mergedParams.rrTarget) >= 3 &&
        Number(mergedParams.maxBars) <= 15;
      const raw = screen(universe, fm, pset.params, 7, strat).map(s => ({
        dir: isShort ? "short" : "long",
        ticker: s.ticker, setup: s.setup, researchStatus,
        // A base validation is not proof of the requested 80/3 threshold.
        grade: eligible ? "A" : "WATCH",
        evidenceStatus: eligible ? "VALIDATED" : "WATCH",
        baseEvidenceStatus: stratHolds ? "VALIDATED" : (promising ? "PROMISING" : "WATCH"),
        eliteStatus: eligible ? "QUALIFIED_OOS" : "RESEARCH_ONLY",
        eliteQualified: eligible,
        eliteReasonCodes: elite.reasons,
        validatedEdge: eligible,
        regimeAligned: isShort ? true : regime.on,
        proposalSource: pset.source,
        signalT: s.signalT,
        barsAgo: s.barsAgo, typicalDays,
        rs: rsRank[s.ticker] ?? 50,
        entry: s.entryRef, stop: s.stop, target: s.target, rr: s.rr,
        maxBars: mergedParams.maxBars ?? 20,
        costRate: (mergedParams.courtage ?? 0) + (mergedParams.slippage ?? 0),
        ledgerMode: "published-levels",
        size: sizeFor(s.entryRef, s.stop), edge: s.edge,
        above200: (() => {
          const b = universe[s.ticker] || [];
          const closes = b.map(x => x.close);
          const ma = sma(closes, 200);
          const i = b.length - 1;
          return i >= 0 && ma[i] != null ? closes[i] > ma[i] : true;
        })(),
        chart: (universe[s.ticker] || []).slice(-22).map(b => ({
          o: round(b.open), h: round(b.high), l: round(b.low), c: round(b.close)
        })),
      }));

      const gated = isShort
        ? raw.filter(x => (x.rs ?? 50) <= (strat.shortRsMax ?? 35))
        : /momentum/i.test(strat.name)
          ? raw.filter(x => (x.rs ?? 50) >= 60)
          : raw;

      for (const s of gated) {
        const key = s.ticker + "|" + s.setup;
        if (!proposalMap.has(key) || isDeployedParameterSet) proposalMap.set(key, s);
      }
    }
    allSetups.push(...proposalMap.values());
  }

  // Chronological ordering is required for any path-dependent metric such as DD.
  pooledOOS.sort((a, b) => new Date(a.t) - new Date(b.t));
  const m = metrics(pooledOOS);
  let eq = 0;
  const equityCurve = pooledOOS.map(t => { eq += t.r; return round(eq); });
  const shadow = allSetups.map(s => ({...s, marketTrendGate:assessDirection(marketTrendV2,s.dir)}));
  const weeklyStudy = demo ? null : weekly.study(universe,indexBars,dataAsOf);
  // These short-horizon comparisons are separate from optimized strategy OOS.
  // Never publish partial results as an empty successful comparison.
  if (!demo && (!weeklyStudy.breakout || !weeklyStudy.bollinger || weeklyStudy.asOf !== dataAsOf))
    throw new Error("Missing five-session comparison");
  const setups = shadow.filter(weekly.active).filter(s=>stratParams.some(sp=>
    sp.strat.name===s.setup && sp.holds && round(sp.m.expectancyLow95)>0 &&
    round(sp.m.profitFactor)>1));
  const ideaRadar = buildIdeaRadar(setups, psychology, 3);
  for(const side of ["long","short"]){
    for(const idea of ideaRadar[side]) idea.marketTrendGate=assessDirection(marketTrendV2,side);
  }

  // Portfolio-aware risk: same-day signals are bootstrapped together.
  const cohorts = buildCohorts(pooledOOS);
  const mc = monteCarlo(cohorts, {
    riskPerTrade: 0.01,
    horizonTrades: 100,
    ruinLevel: 0.75,
    drawdownThreshold: 0.25,
    sims: 5000,
  });
  const risk = mc ? {
    riskPerTrade: 1,
    horizon: 100,
    model: "signal-cohort bootstrap",
    cohortCount: cohorts.length,
    maxConcurrentTrades: maxConcurrentTrades(pooledOOS),
    medianMaxDD: round(mc.medianMaxDD * 100, 1),
    p95MaxDD: round(mc.p95MaxDD * 100, 1),
    medianReturn: round(mc.medianReturn * 100, 1),
    drawdown25Prob: round(mc.drawdownThresholdProb * 100, 1),
    ruinProb: round(mc.ruinProb * 100, 1),
  } : null;

  // 4) proposal ledger: only immutable v2 proposal outcomes are displayed
  const ledgerPath = path.join(__dirname, "public", `ledger-${key}.json`);
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const allClosed = updateLedger(ledgerPath, universe, shadow.filter(s=>s.barsAgo===0 && s.researchStatus==="RESEARCH"));
  // Old already-closed records assumed perfect stop fills. Preserve them in
  // the ledger for audit, but never mix them into the revised track record.
  const closed = allClosed.filter(r => r.fillModel === "gap-aware-v1");
  const closedChronological = closed.slice().sort((a, b) =>
    new Date(b.closedAt || 0).getTime() - new Date(a.closedAt || 0).getTime()
  );
  const trackRecord = closedChronological.slice(0, 8).map(r => ({
    ticker: r.ticker, setup: r.setup, r: r.r
  }));
  const ledgerWins = closed.filter(r => Number(r.r) > 0).length;
  const trackRecordSummary = {
    closed: closed.length,
    wins: ledgerWins,
    losses: closed.length - ledgerWins,
    winRate: closed.length ? round((ledgerWins / closed.length) * 100, 1) : 0,
    netR: round(closed.reduce((sum, r) => sum + (Number(r.r) || 0), 0), 2),
    costAdjusted: true,
    basis: "gap-aware-v1: displayed proposal levels, future OHLC gap-aware exit, round-trip costs; historical legacy outcomes excluded",
  };

  // Exploratory psychology study on historical OOS strategy outcomes.
  // Strictly uses index + constituent data as of the PRE-entry signal close.
  // Rules were chosen after seeing past outcomes, so this is NOT new
  // independent OOS proof and is never used to upgrade elite qualification.
  const readHistoricalSentiment=createHistoricalSentiment(indexBars,universe);
  const observedTrades=stratParams.flatMap(sp=>sp.trades.map(trade=>({
    ...trade,dir:sp.strat.dir==="short"?"short":"long",
  })));
  const psychologyStudy=compareSentiment(observedTrades,readHistoricalSentiment);

  // per-strategi-sammanfattning (för loggning)
  const strategies = stratParams.map(sp => {
    let seq = 0;
    return {
      name: sp.strat.name,
      researchStatus: weekly.classify(sp.m, sp.elite.observed?.plannedRR),
      expectancyR: round(sp.m.expectancy ?? 0),
      winRate: Math.round((sp.m.winRate ?? 0) * 100),
      profitFactor: pfOut(sp.m.profitFactor ?? 0),
      n: sp.m.n ?? 0,
      holds: sp.holds,
      evidenceStatus: sp.holds ? "VALIDATED" : (sp.promising ? "PROMISING" : "WATCH"),
      expectancyLow95: round(sp.m.expectancyLow95 ?? 0),
      expectancyHigh95: round(sp.m.expectancyHigh95 ?? 0),
      positiveWindowRate: round((sp.positiveWindowRate ?? 0) * 100, 0),
      walkForwardWindows: sp.evaluatedWindows ?? sp.windows?.length ?? 0,
      executionDrift: executionDriftStats(sp.trades),
      params: sp.params,
      proposalParams: sp.proposalParams,
      elite: sp.elite,
      psychologyStudy:compareSentiment(sp.trades.map(t=>({
        ...t,dir:sp.strat.dir==="short"?"short":"long"
      })),readHistoricalSentiment),
      equityCurve: sp.trades.map(t => { seq += t.r; return round(seq); }),
    };
  });

  return {
    label, currency, dataAsOf,
    // Immutable completed-session index snapshot. Never label this as a live quote.
    indexSnapshot: {
      symbol: indexSymbol,
      source: demo ? "SYNTHETIC_DEMO" : "YAHOO_FINANCE",
      priceType: "COMPLETED_DAILY_CLOSE",
      asOf: dataAsOf,
      close: indexBars?.length ? round(indexBars[indexBars.length - 1].close, 2) : null,
      fetchedAt: new Date().toISOString(),
    },
    edge: {
      expectancyR: round(m.expectancy ?? 0), winRate: Math.round((m.winRate ?? 0) * 100),
      profitFactor: pfOut(m.profitFactor ?? 0), maxDDR: round(-realizedDrawdownR(pooledOOS), 1),
      expectancyLow95: round(m.expectancyLow95 ?? 0),
      expectancyHigh95: round(m.expectancyHigh95 ?? 0),
      n: m.n ?? 0, oosLabel: "market-level calendar-aligned walk-forward (OOS)",
      holds: stratParams.some(sp => sp.holds),
      validatedStrategies: stratParams.filter(sp => sp.holds).length,
      promisingStrategies: stratParams.filter(sp => sp.promising).length,
    },
    strategies,
    psychology, ideaRadar, psychologyStudy, marketTrendV2,
    regime: { on: regime.on, label: regime.on ? "risk-on" : "risk-off", basis: "index vs 200-day average", breadth },
    risk,
    validation: {
      procedure: "market-level calendar-aligned walk-forward; deployment filters applied in IS and OOS",
      rs: "point-in-time cross-sectional 63-session rank, applied in IS and OOS",
      regime: "signal-bar index close vs SMA200, applied in IS and OOS",
      executionReference: "proposal levels anchored to latest completed close; OOS fills use next-session open",
      executionDrift: executionDriftStats(pooledOOS),
      caveats: [
        "Historical validation uses the current/curated universe; survivorship bias is not fully eliminated.",
        "Drawdown uses realized exits rather than mark-to-market equity and can understate intratrade drawdown.",
        "Daily OHLC cannot reveal intraday ordering beyond the conservative stop-first rule when both stop and target are touched.",
        "Daily share-price bars cannot fully model mini-future/turbo spreads, financing, knock-out and gap illiquidity.",
        "Archived proposal-ledger-v2 dividend-adjusted records are retained but excluded from quoted-OHLC v3 track-record totals.",
        "Fear/Greed is an unvalidated proxy from completed price/breadth data; it is NOT the CNN Fear & Greed Index and is not an OOS-tested alpha feature.",
        "Sentiment study retrospectively filters earlier strategy OOS outcomes; hypothesis selected after observing earlier market data. It is descriptive only, NOT independently held-out alpha. Signal dates prevent next-day lookahead.",
        "Retrospective aggregate study pools trade records across strategies (some tickers/signals can overlap), so sample independence is not assumed.",
        "The long/short idea radar is a watchlist: self-reported distraction, revenge and FOMO cannot be known automatically.",
      ],
    },
    rTrades: pooledOOS.map(t => round(t.r)),
    rClusters: cohorts.map(x => ({ date: x.date, r: round(x.r), n: x.n })),
    ranking: {
      method: "heuristic evidence-tier + trend + expectancy + R:R + RS + freshness",
      validated: false,
      note: "Ranking orders proposals; it is not itself a separately validated alpha model.",
    },
    eliteTarget: { winRate: 0.80, plannedRR: 3, realizedPayoff: 3, minimumOosTrades: 100,
      qualifiedStrategies: stratParams.filter(sp => sp.elite.qualified).length,
      note: "Aspirational, pre-registered OOS evidence gate; no optimization to pass. No automatic orders." },
    weeklyAudit: weekly.audit(closed),
    weeklyStudy,
    equityCurve, setups, trackRecord, trackRecordSummary, trackRecordSource: "proposal-ledger-v3-quoted-ohlc",
  };
}

if (require.main === module) (async () => {
  const dl = require("./data-live");
  // Previously PUBLISHED history is not a surrogate for missing completed prices.
  // It remains independently dated, clearly STALE, and NEVER marked as a new entry.
  let previous = null;
  try {
    const p = path.join(__dirname, "public", "data.json");
    if (fs.existsSync(p)) previous = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (error) { console.warn("[CACHE_UNREADABLE] Prior verified snapshot unavailable:", error.message); }
  const problems = [];
  async function independentlyBuild(key, spec) {
    try {
      const fresh = await buildMarket(spec);
      return { ...fresh, dataStatus: demo ? "DEMO" : "CURRENT", dataWarning: null };
    } catch (error) {
      if (demo) throw error;
      const message = String(error?.message || error);
      // Only recover from the VERIFIED provider-not-ready failure class.
      // Programming errors, malformed plans and broken strategy logic MUST
      // fail the workflow, not silently fall back to yesterday's results.
      if (!/^\[DATA_NOT_READY\]/.test(message) &&
          !/^Datahämtning misslyckades:/.test(message)) throw error;
      console.error("[" + key + " DATA_NOT_READY] " + message);
      problems.push({market:key,reason:message.slice(0,500)});
      const historical = previousVerifiedMarket(previous, key);
      console.warn("[" + key + " HISTORICAL_ONLY] Retaining previously published " + historical.dataAsOf +
                   "; no new entry for this market if stale.");
      return historical;
    }
  }
  // As of 2026-11-23 AG Invest makes NO new US research proposals.
  // Keep verified US history for audits/schema compatibility without running
  // Yahoo US requests, ranking US symbols or re-emitting old setups.
  const US = demo ? await independentlyBuild("US", {
    key: "US", label: "Archived US demonstration", currency: "$",
    realTickers: [], demoTickers: dl.US_LARGE, demoEdge: 0.9, demoSeed: 300,
    indexSymbol: dl.US_INDEX, demoIndexSeed: 9001,
  }) : (() => {
    const history = previousVerifiedMarket(previous, "US");
    return {
      ...history, dataStatus: "STALE", scopeStatus: "ARCHIVED_HISTORY_ONLY",
      setups: [], ideaRadar: { long: [], short: [], conflicts: [] },
      dataWarning: "Historical US research archive only. AG Invest only trades OMXS30. No US candidate or new entry.",
    };
  })();
  const SE = await independentlyBuild("SE", {
    key: "SE", label: "Sweden", currency: "kr",
    realTickers: demo ? [] : dl.OMXS30, demoTickers: dl.OMXS30.map(t => t.replace(".ST", "")), demoEdge: 0.8, demoSeed: 600,
    indexSymbol: dl.SE_INDEX, demoIndexSeed: 9002,
  });

  const publishedAt = new Date();
  const publication = demo ? null : publicationStatus({US,SE}, publishedAt);
  if (!demo && !publication.SE.current) {
    throw new Error("[DATA_NOT_READY] OMXS30 lacks a verified completed Stockholm session; no publication");
  }
  const out = {
    pipelineVersion: 2,
    generatedAt: publishedAt.toISOString(), demo,
    strategyScope: "OMXS30_ONLY",
    scopeAsOf: SE.dataAsOf,
    scopeDecisionDate: require("./omxs30-universe").stockholmDecisionDate(publishedAt),
    temporaryIndexExceptions: require("./omxs30-universe").temporaryIndexExceptions(require("./omxs30-universe").stockholmDecisionDate(publishedAt)),
    markets: { US, SE },
    ...(demo ? {} : {publication, sourceIssues: problems}),
  };
  const dir = path.join(__dirname, "public");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify(out, null, 2));
  console.log(`Skrev public/data.json (demo=${demo})`);
  for (const k of ["SE"]) {
    const mk = out.markets[k];
    console.log(`  ${k}: regime ${mk.regime.label} · combined ${mk.edge.expectancyR}R ${mk.edge.winRate}% PF${mk.edge.profitFactor} n=${mk.edge.n} holds=${mk.edge.holds} · ${mk.setups.length} setups`);
    mk.strategies.forEach(s => console.log(`      - [${s.evidenceStatus}] ${s.name}: ${s.expectancyR}R ${s.winRate}% PF${s.profitFactor} n=${s.n} · WF+ ${s.positiveWindowRate}% · gap|med ${s.executionDrift?.medianAbsGapPct ?? 0}%`));
  }
})();
module.exports = { updateLedger };
