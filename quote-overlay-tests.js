"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {normalizeQuote,comparePlan,plansFromDaily,collect}=require("./quote-overlay");
const now=new Date("2026-12-03T15:18:00Z");
const base={symbol:"TELIA.ST",currency:"SEK",quoteType:"EQUITY",exchangeTimezoneName:"Europe/Stockholm",regularMarketPrice:50.52,regularMarketTime:new Date("2026-12-03T15:17:30Z"),regularMarketDayHigh:51.32,regularMarketDayLow:50.24,regularMarketPreviousClose:51.32,marketState:"REGULAR",exchangeDataDelayedBy:0};
const context={dataAsOf:"2026-12-02",decisionDate:"2026-12-03",publicationCurrent:true};
const plan={ticker:"TELIA.ST",direction:"LONG",entry:51.32,stop:50.42,target:52.82,source:"SYNTHETIC_TEST"};
const norm=(patch={})=>normalizeQuote("TELIA.ST",{...base,...patch},{now});
test("valid recent quote carries timestamp and never authorizes orders",()=>{
 const q=norm();assert.equal(q.status,"RECENT");assert.equal(q.ageSeconds,30);assert.equal(q.tradeAuthorization,false);
 assert.equal(comparePlan(plan,q,context).status,"STOP_LEVEL_TOUCHED");assert.equal(comparePlan(plan,q,context).rr,null);
});
test("stale, delayed, unknown delay, closed, missing timestamps, wrong identity and currency fail closed",()=>{
 for(const [patch,status] of [[{regularMarketTime:new Date("2026-12-03T15:00:00Z")},"STALE"],[{exchangeDataDelayedBy:15},"DELAYED"],[{exchangeDataDelayedBy:null},"DELAY_UNKNOWN"],[{marketState:"CLOSED"},"MARKET_NOT_REGULAR"],[{regularMarketTime:new Date("2026-12-02T15:00:00Z")},"PREVIOUS_SESSION"],[{regularMarketTime:undefined},"UNAVAILABLE"],[{regularMarketTime:new Date("2026-12-03T15:19:00Z")},"UNAVAILABLE"],[{currency:"USD"},"UNAVAILABLE"],[{symbol:"WRONG.ST"},"UNAVAILABLE"],[{regularMarketDayLow:undefined},"RANGE_UNVERIFIED"]]){
 const q=norm(patch);assert.equal(q.status,status);assert.equal(comparePlan(plan,q,context).rr,null);
 }
});
test("long and short R/R from fresh quote; both levels touched never infer sequence",()=>{
 const q=norm({regularMarketDayLow:50.5,regularMarketDayHigh:51.32});
 assert.ok(Math.abs(comparePlan(plan,q,context).rr-23)<1e-8);
 assert.equal(comparePlan(plan,norm({regularMarketDayHigh:53}),context).status,"BOTH_LEVELS_TOUCHED");
 const short={ticker:"TELIA.ST",direction:"SHORT",entry:50.8,stop:52,target:49};
 assert.ok(Math.abs(comparePlan(short,q,context).rr-(1.52/1.48))<1e-8);
 assert.equal(comparePlan(short,norm({regularMarketDayHigh:52}),context).status,"STOP_LEVEL_TOUCHED");
 assert.equal(comparePlan(plan,q,{...context,publicationCurrent:false}).rr,null);
});
test("daily metadata and OMXS30 membership enforced; provider failures explicit",async()=>{
 const daily={scopeDecisionDate:context.decisionDate,publication:{SE:{status:"CURRENT",current:true,expected:context.dataAsOf,dataAsOf:context.dataAsOf}},markets:{SE:{dataAsOf:context.dataAsOf,ideaRadar:{long:[{...plan,direction:"long"},{...plan,ticker:"LIFCO-B.ST",direction:"long"}],short:[]}}}};
 assert.equal(plansFromDaily(daily,context.decisionDate).plans.length,1);
 assert.equal(plansFromDaily(daily,"2026-12-04").publicationCurrent,false);
 const r=await collect({now:()=>now,daily,selectedTickers:["TELIA.ST","SAND.ST"],quote:async t=>{if(t==="SAND.ST")throw Error("mock");return base;}});
 assert.equal(r.recent,1);assert.equal(r.quotes[1].reason,"PROVIDER_ERROR");assert.equal(r.comparisons[0].status,"STOP_LEVEL_TOUCHED");
 await assert.rejects(collect({now:()=>now,daily,selectedTickers:["LIFCO-B.ST"],quote:async()=>base}));
});

const {plansFromOmxs}=require("./omxs-quote-plans");
// Synthetic data only. The legacy candidates-log header is intentionally
// shorter than its current rows, matching the observed producer contract.
const omxsFixture={
 report:[
 "OMXS30 SCREENER · 2026-12-03",
 "Rapportdag: 2026-12-03 · all ranking/entry/stop/mål använder gemensam stängningsdata från 2026-12-02.",
 "=== 0B · ORAKLET TOPP 3 — teknisk trend + relativ styrka ===",
 "    QUALIFIED = kvalitetssäkrad BEVAKNING, ALDRIG automatisk entry. D-1: 2026-12-02.",
 "    Telia | teknisk score 80/100 | RS3m 10 | RS1m 2 | rapport: kontrollera manuellt före affär",
 "=== 1 · MOMENTUM — test ===",
 "1. Telia 100.00 | RS3m 10",
 "      plan(LONG): entry ~100.00 · stop 95.00 (1.2×ATR) · mål 110.00 (R/R 2.00) · 1R 105.00 · måltyp 2×ATR · max 10 dagar",
 "=== 2 · SQUEEZE — test ===",
 "1. Telia 100.00 | RS3m 10",
 "      plan(LONG): entry ~100.00 · stop 95.00 (1.2×ATR) · mål 115.00 (R/R 3.00) · 1R 105.00 · måltyp 2.5×ATR · max 15 dagar",
 "=== 3 · STUDS — test ===",
 "=== 4 · SVAGAST — test ===",
 "1. Sandvik 200.00 | RS3m -10",
 "      plan(SHORT): entry ~200.00 · stop 210.00 (1.2×ATR) · mål 180.00 (R/R 2.00) · 1R 190.00 · måltyp 2.4×ATR · max 10 dagar"
 ].join("\n"),
 orakletCsv:"date,data_date,ticker,direction,grade,score,close,rs63,rs21,organic_growth_yoy,margin_delta_pp,report_period,report_source\n2026-12-03,2026-12-02,TELIA.ST,LONG,QUALIFIED_WATCH,80,100,10,2,,,,",
 candidatesCsv:[
 "date,list,name,ticker,close,rs63,r21,rsi,pctB,atrPct,vol,dHigh20,taken,result_R,note",
 "2026-12-03,momentum,Telia,TELIA.ST,100.00,10,2,60,0.9,1,1,-1,100.00,95.00,110.00,2.00,10,LONG",
 "2026-12-03,squeeze,Telia,TELIA.ST,100.00,10,2,60,0.9,1,1,-1,100.00,95.00,115.00,3.00,15,LONG",
 "2026-12-03,weakest,Sandvik,SAND.ST,200.00,-10,-2,50,0.5,2,1,-5,200.00,210.00,180.00,2.00,10,SHORT"
 ].join("\n"),
 decisionDate:context.decisionDate,expectedDataDate:context.dataAsOf
};
test("OMXS30 sources agree; Oraklet status and separate strategy levels are retained",()=>{
 const r=plansFromOmxs(omxsFixture);assert.equal(r.publicationCurrent,true,r.reason);
 assert.equal(r.plans.length,3);assert.equal(r.plans.filter(p=>p.orakletQualified).length,2);
 assert.deepEqual(r.plans.filter(p=>p.ticker==="TELIA.ST").map(p=>p.target),[110,115]);
 assert.equal(r.plans[2].direction,"SHORT");
});
test("date, CSV plan tampering, duplicate, missing and contradictory qualification fail closed",()=>{
 for(const patch of [
 {expectedDataDate:"2026-12-01"},
 {candidatesCsv:omxsFixture.candidatesCsv.replace("115.00","116.00")},
 {candidatesCsv:omxsFixture.candidatesCsv+"\n"+omxsFixture.candidatesCsv.split("\n")[1]},
 {candidatesCsv:omxsFixture.candidatesCsv.split("\n").slice(0,-1).join("\n")},
 {orakletCsv:omxsFixture.orakletCsv.replace("QUALIFIED_WATCH","WATCH")},
 {orakletCsv:omxsFixture.orakletCsv.replace("80,100","81,100")},
 {report:omxsFixture.report.replace("D-1: 2026-12-02","D-1: 2026-12-01")}
 ]){const r=plansFromOmxs({...omxsFixture,...patch});assert.equal(r.publicationCurrent,false);assert.deepEqual(r.plans,[]);}
});
test("collect overlays both sources without overwriting levels",async()=>{
 const daily={scopeDecisionDate:context.decisionDate,publication:{SE:{status:"CURRENT",current:true,expected:context.dataAsOf,dataAsOf:context.dataAsOf}},markets:{SE:{dataAsOf:context.dataAsOf,ideaRadar:{long:[{...plan,direction:"long"}],short:[]}}}};
 const r=await collect({now:()=>now,daily,omxs:omxsFixture,selectedTickers:["TELIA.ST"],quote:async()=>base});
 assert.equal(r.omxsPublicationCurrent,true);
 assert.deepEqual(r.comparisons.map(p=>[p.source,p.target]),[["EdgeAI",52.82],["OMXS30",110],["OMXS30",115]]);
});
