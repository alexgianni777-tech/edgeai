"use strict";
/* Research-only diagnostic. V1 is preserved; V2 resolves exits before requiring later bars. */
const assert=require("node:assert/strict");
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const DAY="2026-12-09", HOLD=5;
const MARKETS={OMXS30:"^OMX",NASDAQ100:"^NDX"};
const PERIODS=[["2021–2023","2021-01-01","2023-12-31"],["2024–2026","2024-01-01",DAY],["Pilot","2021-01-01",DAY]];
const COSTS=[20,40]; // basis points per round trip, same on candidates and comparator
function indicator(b,i,n){const a=b.slice(i-n+1,i+1);return a.length===n?avg(a.map(v=>v.close)):null;}
function atr(b,i){return avg(b.slice(i-13,i+1).map((v,n)=>{const prev=b[i-14+n].close;return Math.max(v.high-v.low,Math.abs(v.high-prev),Math.abs(v.low-prev));}));}
function asset(b){
 const by=new Map();
 for(const x of b.sort((a,b)=>a.t-b.t)){
  const dt=new Date(x.t);if(!Number.isFinite(+dt))continue;
  const day=dt.toISOString().slice(0,10);
  if(day>DAY||![x.open,x.high,x.low,x.close].every(v=>Number.isFinite(v)&&v>0)||x.low>Math.min(x.open,x.close)||x.high<Math.max(x.open,x.close))continue;
  by.set(day,{...x,day});
 }
 const bars=[...by.values()].sort((a,b)=>a.day.localeCompare(b.day));
 return {bars,idx:new Map(bars.map((b,i)=>[b.day,i]))};
}
function retAt(s,days,atrAt,cost=0){
 if(days.length!==HOLD+1)return null;
 const get=i=>s.bars[s.idx.get(days[i])];
 const entry=get(0);
 if(!entry)return null; // No fill at the pre-registered entry session.
 const buy=entry.open, stop=buy-1.5*atrAt;
 if(!(stop>0&&stop<buy))return null;
 const net=sell=>sell/buy-1-cost/10000;
 for(let i=0;i<HOLD;i++){
   const b=get(i);
   if(!b)return null; // Could have hit the stop; later prices cannot resolve this.
   if(b.open<=stop)return net(b.open);
   if(b.low<=stop)return net(stop);
 }
 const exit=get(HOLD);
 return exit ? net(exit.open) : null;
}
function pullback(b,i){
 if(b[i].close<=b[i-1].high)return false;
 let run=0, near=false;
 for(let j=i-1;j>=i-6&&b[j].close<b[j-1].close;j--){
  run++;
  if(b[j].close<indicator(b,j,50))return false;
  near ||= Math.abs(b[j].close-indicator(b,j,20))<=.5*atr(b,j);
 }
 return run>=2&&run<=5&&near;
}
function outcomeAudit(){return {attemptedDays:0, incompleteDays:0,
 selected:{expected:0,resolved:0}, control:{expected:0,resolved:0}};}
function matchedDay(audit,selected,control){
 audit.attemptedDays++;
 for(const [arm,rows] of [["selected",selected],["control",control]]){
  audit[arm].expected+=rows.length;
  audit[arm].resolved+=rows.filter(x=>x.result!==null).length;
 }
 const incomplete=[...selected,...control].some(x=>x.result===null);
 if(incomplete)audit.incompleteDays++;
 return !incomplete;
}
function makeCohorts(benchmark, byTicker, dates, fit){
 const stocks=Object.entries(byTicker).map(([ticker,st])=>[ticker,st]);
 const cohort={rs:[],pullback:[]};
 const audit={rs:outcomeAudit(),pullback:outcomeAudit()};
 for(let i=199;i+HOLD+1<dates.length;i++){
  const day=dates[i]; if(day<fit[1]||dates[i+HOLD+1]>fit[2])continue;
  const bb=benchmark.bars, ix=benchmark.idx.get(day);
  if(bb[ix].close<=indicator(bb,ix,200))continue;
  const ranked=[];
  for(const [ticker,s] of stocks){
   const j=s.idx.get(day); if(j===undefined||j<199|| s.bars[j-63].day!==dates[i-63])continue;
   const b=s.bars;
   if(b[j].close<=indicator(b,j,50)||b[j].close<=indicator(b,j,200))continue;
   ranked.push({ticker,s,j,rs:(b[j].close/b[j-63].close)/(bb[ix].close/bb[ix-63].close)-1});
  }
  if(ranked.length<10)continue;
  ranked.sort((a,b)=>b.rs-a.rs||a.ticker.localeCompare(b.ticker));
  const top=ranked.slice(0,Math.ceil(ranked.length*.2));const days=dates.slice(i+1,i+HOLD+2);
  const mapped=ranked.map(o=>({...o,result:retAt(o.s,days,atr(o.s.bars,o.j))}));
  const map=new Map(mapped.map(x=>[x.ticker,x]));
  function compare(kind, selected0, control0){
   if(!selected0.length||control0.length<2)return;
   const sel=selected0.map(x=>map.get(x.ticker));
   const ctl=control0.map(x=>map.get(x.ticker));
   if(!matchedDay(audit[kind],sel,ctl))return;
   const m=avg(sel.map(x=>x.result));const c=avg(ctl.map(x=>x.result));
   cohort[kind].push({day,selected:sel.map(x=>({ticker:x.ticker,r:x.result})),m,c,excess:m-c});
  }
  compare("rs",top,ranked.slice(top.length));
  const triggered=top.filter(o=>pullback(o.s.bars,o.j));
  const chosen=new Set(triggered.map(o=>o.ticker));
  compare("pullback",triggered,top.filter(o=>!chosen.has(o.ticker)).length>=2?top.filter(o=>!chosen.has(o.ticker)):[]);
 }
 return {cohort,audit};
}
function boot(a,block=20){
 if(a.length<block*2)return null;
 let state=216429;
 const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
 const vals=[];
 for(let b=0;b<3000;b++){
  let total=0,k=0;
  while(k<a.length){
   const s=Math.floor(random()*a.length);
   for(let j=0;j<block&&k<a.length;j++,k++)total+=a[(s+j)%a.length];
  }
  vals.push(total/a.length);
 }
 vals.sort((a,b)=>a-b);
 return [vals[75],vals[2924]];
}
function summary(cohort,audit){
 const trade=cohort.flatMap(x=>x.selected);
 return {cohortDays:cohort.length,stockRows:trade.length,uniqueSymbols:new Set(trade.map(r=>r.ticker)).size,
  outcomeStatus:!audit.attemptedDays?"NO_SIGNAL_DAYS":audit.incompleteDays?"INCOMPLETE_DIAGNOSTIC_ONLY":"COMPLETE_OUTCOMES_PILOT_ONLY",
  audit, meanExcess:avg(cohort.map(r=>r.excess)),
  excessCI20:boot(cohort.map(r=>r.excess)),excessCI60:boot(cohort.map(r=>r.excess),60),
  costs:COSTS.map(bps=>({roundTripBps:bps,meanNetCohort:avg(cohort.map(x=>x.m-bps/10000)),
       meanNetControl:avg(cohort.map(x=>x.c-bps/10000)),meanNetRows:avg(trade.map(x=>x.r-bps/10000))}))};
}
async function probeTerminalCoverage(loader){
 const fixtures=[["ATVI","2023-07-17"],["SPLK","2024-03-18"]];
 return Promise.all(fixtures.map(async ([ticker,indexRemoval])=>{
  try{
   const bars=asset(await loader(ticker,{years:7})).bars;
   return {ticker,indexRemoval,bars:bars.length,first:bars[0]?.day??null,last:bars.at(-1)?.day??null,
    nearRemoval:bars.filter(x=>Math.abs(Date.parse(x.day)-Date.parse(indexRemoval))<=10*86400000).map(x=>x.day),
    terminalSettlementVerified:false};
  }catch(e){return {ticker,indexRemoval,bars:0,error:String(e.message).slice(0,135),terminalSettlementVerified:false};}
 }));
}
async function evaluate(loader){
 const {tickersForSession}=require("../omxs30-universe.js");
 const ndx=require("../cross-asset-ndx.json").tickers;
 const scopes={OMXS30:tickersForSession(DAY),NASDAQ100:ndx};
 assert.equal(scopes.OMXS30.length,30);assert.equal(ndx.length,101);
 const out={mode:"CURRENT_CONSTITUENTS_RETROSPECTIVE_ONLY",asOf:DAY,
  source:"Yahoo Finance daily quoted OHLC via EdgeAI; prices may be split-adjusted and are not total returns",
  caveats:["No historical index membership; survivorship and selection bias. 2021–26 is not an untouched holdout.",
   "Daily cohorts overlap. Stock rows are not independent trades. No portfolio backtest, volume/slippage verification, financing, spreads or currency costs beyond fixed assumptions.",
   "Retrospective geographic control is not prospective validation. Interval is descriptive, not corrected for all multiple testing.",
   "V2: stop fills are resolved in time order; a missing post-exit bar cannot erase a fill. No fill is invented for any unresolved bar.",
   "If either arm has unresolved outcomes, all results for the period are diagnostic only. Numeric summaries describe full-outcome cohort days, not the excluded days.",
   "Equal round-trip costs cancel from matched excess. Extra costs paid by selected stocks would reduce the matched excess one for one. Watch only, no orders."],
  rules:{rs:"Top 20% RS63 among stocks above SMA50+200 vs the rest of the same-day eligible pool; local benchmark above SMA200.",
   pullback:"Within top 20%, select 2–5 falling closes near SMA20 with no SMA50 breach, break previous high; comparison: other top stocks same day. Requires ≥2 controls.",
   execution:"Enter next listed benchmark session open, five open-to-open sessions, stop 1.5 ATR below entry, open through stop uses opening price. Same costs on both arms."},markets:{}};
 for(const [market,universe] of Object.entries(scopes)){
  const index=MARKETS[market], items=[index,...universe], booked={};
  for(let i=0;i<items.length;i+=4){
   await Promise.all(items.slice(i,i+4).map(async t=>{
    try{booked[t]=asset(await loader(t,{years:7}));}catch(e){booked[t]=null;console.error(t+": "+String(e.message).slice(0,135));}
   }));
   if(i+4<items.length)await new Promise(r=>setTimeout(r,350));
  }
  const eligible=Object.fromEntries(universe.filter(t=>booked[t]?.bars.length>=200).map(t=>[t,booked[t]]));
  const coverage={requested:universe.length,providerRows:universe.filter(t=>booked[t]?.bars.length).length,eligibleAtLeast200:Object.keys(eligible).length,
    missingOrShort:universe.filter(t=>!eligible[t]),totalDailyBars:Object.values(eligible).reduce((a,b)=>a+b.bars.length,0)};
  const bm=booked[index];
  if(!bm||bm.bars.length<250||Object.keys(eligible).length<universe.length*.8){out.markets[market]={coverage,status:"BLOCKED_DATA"};continue;}
  const rows={coverage,benchmarkRange:[bm.bars[0].day,bm.bars.at(-1).day],status:"PILOT_ONLY",periods:{}};
  const dates=bm.bars.map(x=>x.day);
  for(const p of PERIODS){
   const {cohort,audit}=makeCohorts(bm,eligible,dates,p);
   rows.periods[p[0]]=Object.fromEntries(Object.entries(cohort).map(([k,a])=>[k,summary(a,audit[k])]));
  }
  out.markets[market]=rows;
 }
 out.removedPriceProbe=await probeTerminalCoverage(loader);
 return out;
}
function tests(){
 const d=["2026-12-01","2026-12-02","2026-12-03","2026-12-04","2026-12-07","2026-12-08"];
 const raw=d.map(x=>({t:new Date(x),open:100,high:101,low:99,close:100}));
 assert.equal(retAt(asset(raw),d,2),0);
 assert.equal(retAt(asset(raw),d,2,20),-.002);
 assert(Math.abs(retAt(asset(raw.map((x,i)=>i===1?{...x,open:90,low:88}:x)),d,2)-(-.1))<1e-10);
 assert.equal(retAt(asset(raw.slice(1)),d,2),null);
 const stopped=raw.map((r,i)=>i===0?{...r,low:95}:r);
 assert(Math.abs(retAt(asset(stopped.slice(0,1)),d,2)+.03)<1e-10);
 assert.equal(retAt(asset(stopped.slice(0,1)),d,2),retAt(asset(stopped),d,2));
 assert.equal(retAt(asset(raw.filter((_,i)=>i!==1).map((r,i)=>i===1?{...r,low:95}:r)),d,2),null);
 assert.equal(retAt(asset(raw.slice(0,-1)),d,2),null);
 const audit=outcomeAudit(), known={result:-.03}, missing={result:null};
 assert.equal(matchedDay(audit,[known,missing],[known,known]),false);
 assert.equal(matchedDay(audit,[known,known],[known,missing]),false);
 assert.equal(matchedDay(audit,[known],[known,known]),true);
 assert.deepEqual(audit,{attemptedDays:3,incompleteDays:2,
  selected:{expected:5,resolved:4},control:{expected:6,resolved:5}});
 assert.equal(summary([],audit).outcomeStatus,"INCOMPLETE_DIAGNOSTIC_ONLY");
 assert.deepEqual(boot(Array(100).fill(0)),[0,0]);
}
if(require.main===module){
 tests();
 if(process.argv[2]==="--test") console.log("Equity pilot execution, gap and missing-outcome tests passed.");
 else evaluate(require("../data-live.js").loadBars).then(o=>{
  console.log(JSON.stringify(o,null,2));
  if(Object.values(o.markets).every(x=>x.status==="BLOCKED_DATA"))process.exitCode=2;
 }).catch(e=>{console.error(e);process.exitCode=1;});
}
