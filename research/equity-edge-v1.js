"use strict";
/* A fixed-rule, historical pilot on today's index members. No production signals. */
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
 const seq=days.map(d=>s.bars[s.idx.get(d)]);
 if(seq.some(b=>!b)||seq.length!==HOLD+1)return null;
 const buy=seq[0].open, stop=buy-1.5*atrAt;
 if(!(stop>0&&stop<buy))return null;
 let sell=seq.at(-1).open;
 for(const b of seq.slice(0,HOLD)){
   if(b.open<=stop){sell=b.open;break;}
   if(b.low<=stop){sell=stop;break;}
 }
 return sell/buy-1-cost/10000;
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
function makeCohorts(benchmark, byTicker, dates, fit){
 const stocks=Object.entries(byTicker).map(([ticker,st])=>[ticker,st]);
 const cohort={rs:[],pullback:[]};
 const missing={rs:0,pullback:0};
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
   const sel=selected0.map(x=>map.get(x.ticker)).filter(x=>x.result!==null);
   const ctl=control0.map(x=>map.get(x.ticker)).filter(x=>x.result!==null);
   missing[kind]+=selected0.length-sel.length;
   if(!sel.length||ctl.length<Math.max(2,Math.ceil(.8*control0.length)))return;
   const m=avg(sel.map(x=>x.result));const c=avg(ctl.map(x=>x.result));
   cohort[kind].push({day,selected:sel.map(x=>({ticker:x.ticker,r:x.result})),m,c,excess:m-c});
  }
  compare("rs",top,ranked.slice(top.length));
  const triggered=top.filter(o=>pullback(o.s.bars,o.j));
  const chosen=new Set(triggered.map(o=>o.ticker));
  compare("pullback",triggered,top.filter(o=>!chosen.has(o.ticker)).length>=2?top.filter(o=>!chosen.has(o.ticker)):[]);
 }
 return {cohort,missing};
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
function summary(cohort,missing){
 const trade=cohort.flatMap(x=>x.selected);
 return {cohortDays:cohort.length,stockRows:trade.length,uniqueSymbols:new Set(trade.map(r=>r.ticker)).size,
  missingFutureBars:missing, meanExcess:avg(cohort.map(r=>r.excess)),
  excessCI20:boot(cohort.map(r=>r.excess)),excessCI60:boot(cohort.map(r=>r.excess),60),
  costs:COSTS.map(bps=>({roundTripBps:bps,meanNetCohort:avg(cohort.map(x=>x.m-bps/10000)),
       meanNetControl:avg(cohort.map(x=>x.c-bps/10000)),meanNetRows:avg(trade.map(x=>x.r-bps/10000))}))};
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
   "Missing next-open events are excluded and counted rather than filled with a later bar. Watch only, no orders."],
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
   const {cohort,missing}=makeCohorts(bm,eligible,dates,p);
   rows.periods[p[0]]=Object.fromEntries(Object.entries(cohort).map(([k,a])=>[k,summary(a,missing[k])]));
  }
  out.markets[market]=rows;
 }
 return out;
}
function tests(){
 const d=["2026-12-01","2026-12-02","2026-12-03","2026-12-04","2026-12-07","2026-12-08"];
 const raw=d.map(x=>({t:new Date(x),open:100,high:101,low:99,close:100}));
 assert.equal(retAt(asset(raw),d,2),0);
 assert.equal(retAt(asset(raw),d,2,20),-.002);
 assert(Math.abs(retAt(asset(raw.map((x,i)=>i===1?{...x,open:90,low:88}:x)),d,2)-(-.1))<1e-10);
 assert.equal(retAt(asset(raw.slice(1)),d,2),null);
 assert.deepEqual(boot(Array(100).fill(0)),[0,0]);
}
if(require.main===module){
 tests();
 if(process.argv[2]==="--test") console.log("Equity pilot execution and gap tests passed.");
 else evaluate(require("../data-live.js").loadBars).then(o=>{
  console.log(JSON.stringify(o,null,2));
  if(Object.values(o.markets).every(x=>x.status==="BLOCKED_DATA"))process.exitCode=2;
 }).catch(e=>{console.error(e);process.exitCode=1;});
}
