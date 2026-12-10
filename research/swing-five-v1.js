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
const VARIANTS={fixed10:{target:.025},fixed20:{target:.05},trail10:{target:.025,trail:.01}};
const K=[1,-1];
function execute(s,days,stop,k,variant){
 const get=i=>s.bars[s.idx.get(days[i])];
 const entry=get(0)?.open;if(!(entry>0))return {status:"unknown"};
 if(k*(entry-stop)<=0)return {status:"cashGap"}; // no chasing through the planned stop
 const target=entry*(1+k*variant.target);
 let level=stop,extreme=entry,armed=false;
 const finish=(p,status)=>({r:k*(p/entry-1),status});
 for(let i=0;i<5;i++){
  const b=get(i);if(!b)return {status:"unknown"};
  const worse=k===1?b.low:b.high,best=k===1?b.high:b.low;
  if(k*(b.open-level)<=0)return finish(b.open,"gapStop");
  if(k*(worse-level)<=0)return finish(level,"stop"); // stop first if intraday order is unknowable
  if(k*(best-target)>=0&&!variant.trail)return finish(target,"target"); // no favorable gap fill assumption
  if(i===4)return finish(b.close,"time");
  if(k*(best-extreme)>0)extreme=best;
  if(variant.trail){
   armed ||= k*(extreme-target)>=0;
   // Daily high/low adjusts the stop only for the next session.
   const next=extreme*(1-k*variant.trail);
   if(armed&&k*(next-level)>0)level=next;
  }
 }
}
function collect(bm, stocks){
 const out={long:[],short:[]}, bars=bm.bars;
 for(let i=199;i+5<bars.length;i++){
  const day=bars[i].day, signal=bars[i], prev=indicator(bars,i,50);
  if(day<"2021-01-01"||bars[i+5].day>DAY)continue;
  const future=bars.slice(i+1,i+6).map(x=>x.day);
  for(const k of K){
   const ranked=[];
   if(k*(signal.close-prev)>0)for(const [ticker,s] of Object.entries(stocks)){
    const j=s.idx.get(day);if(j===undefined||j<63||s.bars[j-63].day!==bars[i-63].day)continue;
    const b=s.bars, past=b.slice(j-20,j), bound=(k===1?Math.max:Math.min)(...past.map(z=>k===1?z.high:z.low));
    if(k*(b[j].close-indicator(b,j,50))<=0||k*(b[j].close-bound)<=0)continue;
    const stop=bound-k*1.5*atr(b,j);
    if(stop<=0)continue;
    ranked.push({s,ticker,stop,score:k*(b[j].close/b[j-63].close-1)});
   }
   ranked.sort((a,b)=>b.score-a.score||a.ticker.localeCompare(b.ticker));
   const pick=ranked[0];
   out[k===1?"long":"short"].push({day,end:future[4],offset:i%5,variant:Object.fromEntries(Object.entries(VARIANTS).map(([v,p])=>[v,pick?execute(pick.s,future,pick.stop,k,p):{status:"cashNoSignal"}]))});
  }
 }
 return out;
}
function stats(series,key){
 const tally={};
 for(const x of series){const t=x.variant[key].status;tally[t]=(tally[t]??0)+1;}
 const fills=series.filter(x=>Number.isFinite(x.variant[key].r)).map(x=>x.variant[key].r);
 const unknown=tally.unknown??0;
 return {scheduled:series.length,filled:fills.length,unknown,statusCounts:tally,
   positiveAt40:fills.filter(x=>x>.004).length,
   netTrade20:fills.length?avg(fills)-.002:null,netTrade40:fills.length?avg(fills)-.004:null,
   netWindow40:series.length>unknown?(fills.reduce((a,b)=>a+b-.004,0)/(series.length-unknown)):null};
}
async function run(loader){
 const scopes={OMXS30:require("../omxs30-universe.js").tickersForSession(DAY),NASDAQ100:require("../cross-asset-ndx.json").tickers};
 const result={mode:"CURRENT_CONSTITUENTS_EXPLORATORY_ONLY",asOf:DAY,
  rules:"Index and stock on same side of SMA50, prior 20-session break confirmed at close, choose strongest 63-session momentum in direction, enter next open, stop 1.5 ATR from breakout, fifth session close. Target 2.5/5% moves or activate 1% trailing at 2.5%, updates from next session only. Underlying returns; no instrument costs except assumed 20/40bp. Five time offsets are separate, not combined. Missing outcomes are unresolved. No holdout or portfolio confidence certification.",markets:{}};
 for(const [market,u] of Object.entries(scopes)){
  const all=[MARKETS[market],...u],book={};
  for(let i=0;i<all.length;i+=4){
   await Promise.all(all.slice(i,i+4).map(async t=>{try{book[t]=asset(await loader(t,{years:7}));}catch(e){console.error(t+": "+String(e.message).slice(0,120));}}));
   if(i+4<all.length)await new Promise(r=>setTimeout(r,350));
  }
  const bm=book[MARKETS[market]], valid=Object.fromEntries(u.filter(t=>book[t]?.bars.length>=200).map(t=>[t,book[t]]));
  if(!bm||Object.keys(valid).length<.8*u.length){result.markets[market]={blocked:true};continue;}
  const m=result.markets[market]={coverage:Object.keys(valid).length,requested:u.length};
  for(const [side,d] of Object.entries(collect(bm,valid))){
   m[side]=Object.fromEntries(Object.keys(VARIANTS).map(v=>[v,{all:stats(d,v),offsets:Array.from({length:5},(_,i)=>stats(d.filter(x=>x.offset===i),v)),
    early:stats(d.filter(x=>x.end<"2024-01-01"),v),late:stats(d.filter(x=>x.day>="2024-01-01"),v)}]));
  }
 }
 return result;
}
function check(){
 const days=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07'], raw=days.map(t=>({t,open:100,high:101,low:99,close:100}));
 const a=(v)=>asset(v.map(x=>({...x,t:new Date(x.t)})));
 const changed=(i,z)=>raw.map((x,j)=>i===j?{...x,...z}:x);
 assert.equal(execute(a(raw),days,97,1,VARIANTS.fixed10).status,"time");
 assert.equal(execute(a(changed(0,{high:104,low:95})),days,97,1,VARIANTS.fixed10).status,"stop");
 assert.equal(execute(a(changed(0,{low:94})),days,103,-1,VARIANTS.fixed20).status,"target");
 assert.equal(execute(a(changed(0,{high:104})),days,97,1,VARIANTS.trail10).status,"gapStop");
 assert.equal(execute(a(raw.slice(0,4)),days,97,1,VARIANTS.fixed10).status,"unknown");
 assert.equal(execute(a(changed(1,{open:90,low:89})),days,97,1,VARIANTS.fixed10).status,"gapStop");
}
check();
if(process.argv[2]==="--test") console.log("Five-day exit tests passed.");
else run(require("../data-live.js").loadBars).then(o=>console.log(JSON.stringify(o,null,2))).catch(e=>{console.error(e);process.exitCode=1;});
