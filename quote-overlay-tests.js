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
