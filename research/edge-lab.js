"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const {dailyExit} = require("../fill-model");
const REGISTRY = require("./experiment-registry.json");
const finite = Number.isFinite;
const positive = x => finite(x) && x > 0;
const mean = a => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
const median = a => {const s=[...a].sort((a,b)=>a-b);return s.length?(s[Math.floor((s.length-1)/2)]+s[Math.ceil((s.length-1)/2)])/2:null};
const check = (v,m) => {if(!v)throw Error(m)};
const dateOK = x => typeof x==="string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && finite(Date.parse(x+"T12:00Z")) && new Date(x+"T12:00Z").toISOString().slice(0,10)===x;
const ts = x => typeof x==="string" && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(x) ? Date.parse(x) : NaN;
const textOK = x => typeof x==="string" && x.trim().length>0;
const tickerOK = x => typeof x==="string" && /^[A-Z0-9-]+\.ST$/.test(x);
function validBar(b,stock=true){
 return b && [b.open,b.high,b.low,b.close].every(positive) && b.high>=Math.max(b.open,b.close) && b.low<=Math.min(b.open,b.close) && (!stock || (finite(b.volume)&&b.volume>=0&&finite(b.dividend)&&b.dividend>=0));
}
function validateDataset(d){
 check(d && d.schemaVersion===1 && d.universe==="OMXS30_POINT_IN_TIME","Wrong dataset schema/universe");
 const p=d.provenance;
 check(p && p.calendarVerified===true && p.membershipVerified===true && p.corporateActionsVerified===true && p.usageAuthorized===true && textOK(p.calendarSource)&&textOK(p.membershipSource)&&textOK(p.priceSource)&&textOK(p.corporateActionSource)&&textOK(p.usageEvidence)&&textOK(p.datasetId)&&p.priceBasis==="SPLIT_ADJUSTED_OHLC_CASH_DIVIDENDS","Missing provenance or usage authorization");
 check(Array.isArray(d.sessions)&&d.sessions.length>=273,"Insufficient sessions");
 let prev=0;
 for(const s of d.sessions){check(dateOK(s.date)&&finite(ts(s.openAt))&&finite(ts(s.closeAt))&&ts(s.openAt)>prev&&ts(s.closeAt)>ts(s.openAt)&&new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ts(s.openAt)))===s.date,"Invalid session chronology");prev=ts(s.closeAt)}
 check(new Set(d.sessions.map(s=>s.date)).size===d.sessions.length&&d.sessions.every((s,i)=>i===0||s.date>d.sessions[i-1].date),"Duplicate/out-of-order session");
 check(d.index&&d.membership&&d.stocks,"Missing input tables");
 for(const s of d.sessions){
  check(validBar(d.index[s.date],false),"Missing/invalid index bar "+s.date);
  const m=d.membership[s.date];
  check(m&&textOK(m.id)&&textOK(m.source)&&finite(ts(m.knownAt))&&ts(m.knownAt)<=ts(s.closeAt)&&Array.isArray(m.tickers)&&m.tickers.length===30&&m.tickers.every(tickerOK)&&new Set(m.tickers).size===30,"Membership incomplete or future-known "+s.date);
  for(const t of m.tickers)check(validBar(d.stocks[t]?.[s.date]),"Missing/invalid member bar "+t+" "+s.date);
 }
 const events=new Map();
 if(d.earningsCoverage?.verified===true){
  check(textOK(d.earningsCoverage.source)&&Array.isArray(d.events),"Missing event coverage source");
  const sessions=new Map(d.sessions.map(s=>[s.date,s]));
  for(const e of d.events){const s=sessions.get(e.date);check(s&&tickerOK(e.ticker)&&e.verified===true&&textOK(e.source)&&finite(ts(e.publishedAt))&&ts(e.publishedAt)<=ts(s.openAt),"Invalid earnings event");const k=e.ticker+"|"+e.date;check(!events.has(k),"Duplicate earnings event");events.set(k,e)}
 }
 return {events,earningsReady:d.earningsCoverage?.verified===true};
}
function sma(a,i,n){return i>=n-1?mean(a.slice(i-n+1,i+1).map(b=>b.close)):null}
function atr(a,i,n=14){if(i<n)return null;return mean(a.slice(i-n+1,i+1).map((b,j)=>{const prev=a[i-n+j].close;return Math.max(b.high-b.low,Math.abs(b.high-prev),Math.abs(b.low-prev))}))}
function rsi(a,i,n=14){if(i<n)return null;let u=0,v=0;for(let j=i-n+1;j<=i;j++){let delta=a[j].close-a[j-1].close;u+=Math.max(0,delta);v+=Math.max(0,-delta)}return u===0&&v===0?50:v===0?100:100-100/(1+u/v)}
function vol(a,i,n=20){if(i<n)return null;const r=a.slice(i-n+1,i+1).map((b,j)=>Math.log(b.close/a[i-n+j].close)),m=mean(r);return Math.sqrt(mean(r.map(x=>(x-m)**2)))}
function relVol(a,i){const m=mean(a.slice(i-20,i).map(x=>x.volume));return positive(m)?a[i].volume/m:0}
function rs(a,i,idx){return a[i].close/a[i-63].close-idx[i].close/idx[i-63].close}
function pullback(a,i){
 const b=a[i];if(!(b.close>sma(a,i,50)&&b.close>sma(a,i,200)&&b.close>a[i-1].high))return false;
 for(let n=2;n<=5;n++){let falling=true,touched=false;for(let j=i-n;j<i;j++){if(!(a[j].close<a[j-1].close&&a[j].close>sma(a,j,50))){falling=false;break}if(Math.abs(a[j].close-sma(a,j,20))<=0.5*atr(a,j))touched=true}if(falling&&touched)return true}
 return false;
}
function signalsAt(d,i,events,earningsReady){
 const sessions=d.sessions,day=sessions[i].date,idx=sessions.slice(i-272,i+1).map(s=>d.index[s.date]),k=idx.length-1;
 if(k<272)return [];
 const tickers=d.membership[day].tickers;
 const histories=tickers.map(t=>[t,sessions.slice(i-272,i+1).map(s=>d.stocks[t]?.[s.date])]);
 // Missing warmup blocks whole cross-sectional day, never rank a partial universe.
 check(histories.every(([,a])=>a.every(b=>validBar(b))),"Missing member warmup "+day);
 const ranked=histories.map(([t,a])=>({t,a,rs:rs(a,k,idx)})).sort((a,b)=>b.rs-a.rs||a.t.localeCompare(b.t));
 const bull=idx[k].close>sma(idx,k,200),quiet=vol(idx,k)<median(Array.from({length:252},(_,j)=>vol(idx,k-252+j)));
 const out=[];
 for(let rank=0;rank<ranked.length;rank++){
  const {t,a}=ranked[rank],b=a[k],risk=1.5*atr(a,k);
  if(!positive(risk))continue;
  const add=(id,side)=>out.push({id,ticker:t,side,signalIndex:i,signalDate:day,membershipSnapshotId:d.membership[day].id,risk,rank:rank+1});
  if(rank<6&&bull&&pullback(a,k))add("HYP-001","long");
  if(bull&&quiet&&b.close>Math.max(...a.slice(k-40,k).map(b=>b.close))&&relVol(a,k)>=1.5&&b.close-sma(a,k,20)<=3*atr(a,k))add("HYP-003","long");
  if(earningsReady&&events.has(t+"|"+day)&&relVol(a,k)>=1.5){const gap=b.open/a[k-1].close-1;if(gap>=0.03&&b.close>a[k-1].close)add("HYP-002","long");if(gap<=-0.03&&b.close<a[k-1].close&&rsi(a,k)>=35)add("HYP-002","short")}
 }
 return out;
}
function simulate(d,s,hold,cost){
 const first=s.signalIndex+1,last=first+hold-1;
 check(last<d.sessions.length,"Outcome not complete");
 const day=i=>d.sessions[i].date,bar=i=>d.stocks[s.ticker]?.[day(i)];
 check(Array.from({length:hold},(_,j)=>bar(first+j)).every(b=>validBar(b)),"Missing forward bar: "+s.ticker);
 const entry=bar(first).open,dir=s.side==="long"?1:-1,stop=entry-dir*s.risk;
 check(positive(stop),"Invalid stop");
 let exit=bar(last).close,exitIndex=last,reason="TIME",dividends=0,exitAtOpen=false;
 for(let i=first;i<=last;i++){
  const b=bar(i);if(i>first)dividends+=b.dividend;
  const fill=dailyExit(b,s.side,stop,null);
  if(fill){exit=fill.price;exitIndex=i;reason=fill.reason;exitAtOpen=reason==="STOP_GAP";break}
 }
 const sideRate=(cost.commissionBps+cost.halfSpreadBps+cost.slippageBps)/10000;
 const calendarDays=Math.max(1,(Date.parse(day(exitIndex))-Date.parse(day(first)))/86400000);
 const borrow=s.side==="short"?entry*cost.borrowAnnualPct/100*calendarDays/365:0;
 const grossR=dir*(exit-entry+dividends)/s.risk,feeR=(sideRate*(entry+exit)+borrow)/s.risk;
 const idxEntry=d.index[day(first)].open,idxExit=d.index[day(last)].close;
 // Same direction, fixed 5/10/15-session index benchmark, gross, no stop; not alpha.
 const benchmarkReturn=dir*(idxExit/idxEntry-1);
 return {...s,entryDate:day(first),exitDate:day(exitIndex),entry,stop,exit,exitReason:reason,exitAtOpen,hold,calendarDays,dividends,costScenario:cost.id,grossR,feeR,netR:grossR-feeR,netReturn:(grossR-feeR)*s.risk/entry,benchmarkReturn};
}
function cohortCI(trades,blockSize=15,iterations=3000){
 const groups=new Map();
 for(const t of trades){const k=Math.floor(t.signalIndex/blockSize),g=groups.get(k)||{sum:0,n:0};g.sum+=t.netR;g.n++;groups.set(k,g)}
 const a=[...groups.values()];if(a.length<10)return {blocks:a.length,ci95:null};
 let seed=123456789;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
 const sample=[];for(let b=0;b<iterations;b++){let sum=0,n=0;for(let j=0;j<a.length;j++){const g=a[Math.floor(rnd()*a.length)];sum+=g.sum;n+=g.n}sample.push(sum/n)}
 sample.sort((a,b)=>a-b);
 return {blocks:a.length,ci95:[sample[Math.floor(iterations*0.025)],sample[Math.floor(iterations*0.975)]]};
}
function metrics(trades){
 const wins=trades.filter(x=>x.netR>0),losses=trades.filter(x=>x.netR<0),profit=wins.reduce((s,t)=>s+t.netR,0),loss=-losses.reduce((s,t)=>s+t.netR,0);
 return {n:trades.length,netExpectancyR:mean(trades.map(t=>t.netR)),profitFactor:loss>0?profit/loss:null,winRate:trades.length?wins.length/trades.length:null,meanNetReturn:mean(trades.map(t=>t.netReturn)),meanGrossIndexBenchmark:mean(trades.map(t=>t.benchmarkReturn)),worstNetR:trades.length?Math.min(...trades.map(t=>t.netR)):null,block15:cohortCI(trades,15),block30:cohortCI(trades,30),effectiveIndependentN:null,portfolioDrawdown:null};
}
function run(d){
 const {events,earningsReady}=validateDataset(d),all=[],skipped=[];
 for(const period of REGISTRY.periods){
  const indices=d.sessions.map((s,i)=>s.date>=period.from&&s.date<=period.to?i:-1).filter(i=>i>=0);
  if(!indices.length)continue;
  const min=indices[0]+REGISTRY.embargoSessions,max=indices.at(-1)-REGISTRY.embargoSessions;
  const busy=new Map();
  for(let i=Math.max(272,min);i+15<=max;i++){
   let ss;try{ss=signalsAt(d,i,events,earningsReady)}catch(e){skipped.push({date:d.sessions[i].date,reason:e.message});continue}
   for(const s of ss)for(const hold of [5,10,15]){
    const key=s.id+"|"+s.ticker+"|"+s.side+"|"+hold;
    if((busy.get(key)??-1)>=i+1)continue;
    // Block repeat entries until the fixed horizon, independent of realized exits/cost.
    try{const results=REGISTRY.costScenarios.map(c=>simulate(d,s,hold,c));for(const t of results)all.push({...t,period:period.id});busy.set(key,i+hold)}catch(e){skipped.push({date:s.signalDate,ticker:s.ticker,id:s.id,reason:e.message})}
   }
  }
 }
 const groups=[];
 for(const h of REGISTRY.hypotheses)for(const side of (h.id==="HYP-002"?["long","short"]:["long"]))for(const period of REGISTRY.periods)for(const hold of [5,10,15])for(const c of REGISTRY.costScenarios){
  const trades=all.filter(t=>t.id===h.id&&t.side===side&&t.period===period.id&&t.hold===hold&&t.costScenario===c.id);
  groups.push({id:h.id,side,period:period.id,hold,costScenario:c.id,status:h.id==="HYP-002"&&!earningsReady?"BLOCKED_EVENTS":trades.length?"EXPLORATORY":"UNTESTED",...metrics(trades)});
 }
 return {schemaVersion:1,scope:REGISTRY.scope,status:"RESEARCH_ONLY",tradeAuthorization:false,datasetId:d.provenance.datasetId,sourceAssertionsNotIndependentlyVerified:true,registryVersion:REGISTRY.version,skipped,groups,certificationBlockers:["No independent provenance audit","Prior trials not fully inventoried / multiplicity not corrected","Effective N and portfolio drawdown not established","Prospective holdout not independently certified",...(skipped.length?["Incomplete observations"]:[])]};
}
if(require.main===module){
 if(!process.argv[2]){console.log(JSON.stringify({status:"BLOCKED_DATA",tradeAuthorization:false,reason:"Supply authorized local point-in-time dataset; no provider calls."},null,2));process.exitCode=2}
 else {try{const bytes=fs.readFileSync(process.argv[2]);const result=run(JSON.parse(bytes));result.datasetSha256=crypto.createHash("sha256").update(bytes).digest("hex");console.log(JSON.stringify(result,null,2))}catch(e){console.error("BLOCKED_DATA: "+e.message);process.exitCode=2}}
}
module.exports={validBar,validateDataset,sma,atr,rsi,vol,relVol,rs,pullback,signalsAt,simulate,cohortCI,metrics,run};
