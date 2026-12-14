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
function asset(b,lastExchangeDay=DAY){
 const by=new Map();
 for(const x of b.sort((a,b)=>a.t-b.t)){
  const dt=new Date(x.t);if(!Number.isFinite(+dt))continue;
  const day=dt.toISOString().slice(0,10);
  if(day>DAY||day>lastExchangeDay||![x.open,x.high,x.low,x.close].every(v=>Number.isFinite(v)&&v>0)||x.low>Math.min(x.open,x.close)||x.high<Math.max(x.open,x.close))continue;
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
   const picks=Object.fromEntries(Object.entries(VARIANTS).map(([v,p])=>[v,ranked.map(o=>execute(o.s,future,o.stop,k,p))]));
   const variant=Object.fromEntries(Object.entries(picks).map(([v,results])=>[v,results[0]??{status:"cashNoSignal"}]));
   const paired=Object.fromEntries(Object.entries(picks).map(([v,results])=>[v,compare(results)]));
   out[k===1?"long":"short"].push({day,end:future[4],offset:i%5,variant,paired, dart:Object.fromEntries(Object.entries(picks).map(([v,results])=>[v,dart(results)]))});
  }
 }
 return out;
}
function compare(rows){
 if(!rows.length)return {status:"noSignal"};
 if(rows.length===1)return {status:"singleton"};
 const [first,...rest]=rows;
 const unresolvedRank=Number(first.status==="unknown");
 const unresolvedControls=rest.filter(x=>x.status==="unknown").length;
 const counts={unresolvedRank,unresolvedControls,expectedControls:rest.length};
 if(unresolvedRank||unresolvedControls)return {status:"unresolved",...counts};
 const net=(x,cost)=>Number.isFinite(x.r)?x.r-cost:0;
 const r=net(first,.004),control=avg(rest.map(x=>net(x,.004)));
 return {status:"paired",r,control,excess:r-control,stress:net(first,.008)-control,...counts};
}
function dart(rows) {
 if(!rows.length)return {status:"noSignal"};
 const filled=x=>Number.isFinite(x.r), unknown=x=>!filled(x)&&x.status!=="cashGap";
 const meta={n:rows.length, unknownRank:Number(unknown(rows[0])), unknownAny:rows.filter(unknown).length,
  fills:rows.filter(filled).length, rankFill:Number(filled(rows[0]))};
 if(meta.unknownAny)return {...meta,status:"unknown"};
 const values=cost=>{const net=x=>filled(x)?x.r-cost:0;
  const rank=net(rows[0]), random=avg(rows.map(net));return {rank,random,lift:rank-random};};
 return {...meta,status:"complete",at40:values(.004),at80:values(.008)};
}
function dartStats(series,key,withInterval=false){
 const rows=series.map(x=>x.dart[key]).filter(x=>x.status!=="noSignal"), complete=rows.filter(x=>x.status==="complete");
 const sum=(arr,key)=>arr.reduce((s,x)=>s+x[key],0);
 const calc=cost=>{
  const a=complete.map(x=>x[cost]);
  const rank=avg(a.map(x=>x.rank)),random=avg(a.map(x=>x.random)),lift=avg(a.map(x=>x.lift));
  return {rank,random,lift,rankPerCalendarWindow:series.length&&a.length ? rank*a.length/(series.length-(rows.length-a.length)):null,
   randomPerCalendarWindow:series.length&&a.length ? random*a.length/(series.length-(rows.length-a.length)):null,
   interval60:withInterval?interval(a.map(x=>x.lift)):null};
 };
 return {calendarWindows:series.length,signalDays:rows.length,complete:complete.length,singletons:rows.filter(x=>x.n===1).length,
  unresolvedDays:rows.length-complete.length,unresolvedRank:sum(rows,"unknownRank"),unresolvedAll:sum(rows,"unknownAny"),
  candidateOutcomes:sum(rows,"n"),fillRank:sum(rows,"rankFill"),fillAll:sum(rows,"fills"),at40:calc("at40"),at80:calc("at80")};
}
function interval(x,block=60){
 if(x.length<2*block)return null;
 let state=216429;const rnd=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
 const vals=[];
 for(let i=0;i<2000;i++){
  let net=0,count=0;
  while(count<x.length){const j=Math.floor(rnd()*x.length);for(let z=0;z<block&&count<x.length;z++,count++)net+=x[(j+z)%x.length];}
  vals.push(net/x.length);
 }
 vals.sort((a,b)=>a-b);return [vals[50],vals[1949]];
}
function pairedStats(series,key,withInterval=false){
 const rows=series.map(x=>x.paired[key]),valid=rows.filter(x=>x.status==="paired");
 return {completeMatchedDays:valid.length,singletonDays:rows.filter(x=>x.status==="singleton").length,
  unresolvedDays:rows.filter(x=>x.status==="unresolved").length,unresolvedRank:rows.reduce((s,x)=>s+(x.unresolvedRank??0),0),
  unresolvedControls:rows.reduce((s,x)=>s+(x.unresolvedControls??0),0),expectedControls:rows.reduce((s,x)=>s+(x.expectedControls??0),0),
  rankNet40:avg(valid.map(x=>x.r)),otherNet40:avg(valid.map(x=>x.control)),netDifference:avg(valid.map(x=>x.excess)),
  rankNet80VsOtherNet40:avg(valid.map(x=>x.stress)),interval60:withInterval?interval(valid.map(x=>x.excess)):null};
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
  rules:"Index and stock on same side of SMA50, prior 20-session break confirmed at close, choose strongest 63-session momentum in direction, enter next open, stop 1.5 ATR from breakout, fifth session close. Target 2.5/5% moves or activate 1% trailing at 2.5%, updates from next session only. Underlying returns; no instrument costs except assumed 20/40bp. Five time offsets are separate, not combined. Missing outcomes are unresolved. No holdout or portfolio confidence certification. Rank 1 vs equally weighted other same-day breakouts; cash gaps return zero, singletons omitted, any unknown blocks matched comparison for that day; both arms 40bp and rank-only 80bp stress. Circular 60-observation bootstrap is descriptive. Dart is the per-signal uniform expectation including rank 1, equal 40/80 bp on both arms, zero for cash gap, complete outcomes only; singleton lift is zero. Current roster, not point-in-time.",markets:{}};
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
    early:stats(d.filter(x=>x.end<"2024-01-01"),v),late:stats(d.filter(x=>x.day>="2024-01-01"),v),
    dart:{all:dartStats(d,v,true),early:dartStats(d.filter(x=>x.end<"2024-01-01"),v),late:dartStats(d.filter(x=>x.day>="2024-01-01"),v),offsets:Array.from({length:5},(_,i)=>dartStats(d.filter(x=>x.offset===i),v))},matched:{all:pairedStats(d,v,true),early:pairedStats(d.filter(x=>x.end<"2024-01-01"),v),late:pairedStats(d.filter(x=>x.day>="2024-01-01"),v),offsets:Array.from({length:5},(_,i)=>pairedStats(d.filter(x=>x.offset===i),v))}}]));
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
 const arm=raw.map((v,i)=>i===0?{...v,high:102.60}:i===1?{...v,open:96,low:95}:v);
 assert(Math.abs(execute(a(arm),days,97,1,VARIANTS.trail10).r+.04)<1e-10);
 assert.equal(compare([{r:.02,status:"stop"}]).status,"singleton");
 assert.equal(compare([{r:.02,status:"stop"},{status:"unknown"}]).unresolvedControls,1);
 assert.equal(compare([{status:"cashGap"},{r:.02,status:"target"}]).r,0);
 assert.equal(dart([{r:.02,status:"stop"}]).at40.lift,0);
 const uneven=dart([{r:.02,status:"stop"},{status:"cashGap"},{r:-.01,status:"stop"}]);
 assert(Math.abs(uneven.at40.random-(.016-.014)/3)<1e-12);
 assert.equal(dart([{r:.02,status:"stop"},{status:"unknown"}]).unknownAny,1);
 const ref=["2024-03-15","2024-03-18","2024-03-22","2024-04-03"].map(t=>({t:new Date(t),open:156.9,high:156.9,low:156.9,close:156.9,volume:300}));
 assert.deepEqual(asset(ref,"2024-03-15").bars.map(x=>x.day),["2024-03-15"]);
}
check();
if(process.argv[2]==="--test") console.log("Five-day exit tests passed.");
else run(require("../data-live.js").loadBars).then(o=>console.log(JSON.stringify(o,null,2))).catch(e=>{console.error(e);process.exitCode=1;});
