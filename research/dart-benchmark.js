"use strict";
// Selection-only comparison. Shared execution/risk, no live trading or data requests.
const E=require("./edge-lab"),R=require("./experiment-registry.json");
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
const stamp=s=>typeof s==="string"&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const day=(d,i)=>d.sessions[i].date;
const positive=x=>Number.isFinite(x)&&x>0;
const SIDE=["long","short"];
function universeAt(d,i){
 const date=day(d,i),members=d.membership[date].tickers;
 assert(i>=126&&i+5<d.sessions.length,"Missing common warmup or forward window");
 const ix=d.sessions.slice(i-126,i+1).map(s=>d.index[s.date]);
 return members.map(ticker=>{
  const a=d.sessions.slice(i-126,i+6).map(s=>d.stocks[ticker]?.[s.date]);
  assert(a.every(b=>E.validBar(b)),"Missing common price coverage "+ticker+" "+date);
  const k=126,c=a[k].close,atr=E.atr(a,k),ma20=E.sma(a,k,20),ma50=E.sma(a,k,50);
  assert(positive(atr),"Invalid ATR "+ticker+" "+date);
  const ret=n=>c/a[k-n].close-1;
  const rs20=ret(20)-(ix[k].close/ix[k-20].close-1);
  const trend=c>ma20&&ma20>ma50&&ma20>E.sma(a,k-5,20)&&ret(20)>0?"long":c<ma20&&ma20<ma50&&ma20<E.sma(a,k-5,20)&&ret(20)<0?"short":null;
  const qScore=.2*ret(21)+.35*ret(63)+.45*ret(126);
  const prior=a.slice(k-10,k);
  const breakout=c>Math.max(...prior.map(b=>b.high))&&E.relVol(a,k)>=1.5&&(Math.max(...prior.map(b=>b.high))-Math.min(...prior.map(b=>b.low)))/atr<=5&&c>ma20&&ma20>ma50;
  return {ticker,trend,rs20,qScore,breakout,risk:1.5*atr};
 });
}
function snapshotAt(d,i,raw){
 const date=day(d,i),s=raw?.[date];
 assert(s&&s.dataAsOf===date&&s.decisionDate===day(d,i+1)&&typeof s.source==="string"&&s.source.trim()&&s.complete===true&&Array.isArray(s.ranked),"Missing frozen complete Asset Screen snapshot "+date);
 const time=stamp(s.generatedAt);
 assert(Number.isFinite(time)&&time>=stamp(d.sessions[i].closeAt)&&time<stamp(d.sessions[i+1].openAt),"Snapshot outside decision window "+date);
 const members=new Set(d.membership[date].tickers),seen=new Set();
 for(const x of s.ranked){assert(members.has(x.ticker)&&SIDE.includes(x.side)&&!seen.has(x.ticker),"Invalid or contradictory archived rank "+date);seen.add(x.ticker)}
 return s.ranked[0]??null;
}
function makeSlots(d,snapshots,{from,to}){
 E.validateDataset(d);
 assert(/^\d{4}-\d{2}-\d{2}$/.test(from)&&/^\d{4}-\d{2}-\d{2}$/.test(to)&&from<=to,"Invalid evaluation dates");
 const out=[];
 // Fixed nonoverlapping 5-session opportunities; no fill-dependent scheduling.
 const first=d.sessions.findIndex(s=>s.date>=from);
 assert(first>=126,"Missing warmup before first evaluation");
 for(let i=first;i+5<d.sessions.length&&day(d,i+5)<=to;i+=5){
  const u=universeAt(d,i),s=snapshotAt(d,i,snapshots);
  const tr=u.filter(x=>x.trend).sort((a,b)=>Math.abs(b.rs20)-Math.abs(a.rs20)||a.ticker.localeCompare(b.ticker))[0];
  const q=u.filter(x=>x.breakout&&x.qScore>0).sort((a,b)=>b.qScore-a.qScore||a.ticker.localeCompare(b.ticker))[0];
  const choose=(x,side)=>x?{ticker:x.ticker,side,risk:x.risk,signalIndex:i,signalDate:day(d,i),membershipSnapshotId:d.membership[day(d,i)].id}:null;
  out.push({i,u,trend:choose(tr,tr?.trend),qullamagiProxy:choose(q,"long"),assetScreen:s?choose(u.find(x=>x.ticker===s.ticker),s.side):null});
 }
 assert(out.length>0,"No complete evaluation slots");
 return out;
}
function rng(seed){let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}}
function runPolicy(d,slots,selector,cost){
 let equity=100,peak=100,drawdown=0,n=0,netR=0,profit=0,loss=0,wins=0;
 for(const slot of slots){
  const s=selector(slot);if(!s)continue;
  const t=E.simulate(d,s,5,cost);
  // Fixed 1% initial equity risk; gross notional <= 100% of equity.
  // Fractional-share abstraction, short collateral assumed, no leverage.
  const fraction=Math.min(.01,t.risk/t.entry);
  const ret=fraction*t.netR;
  assert(Number.isFinite(ret)&&ret>-1,"Insolvency or invalid modeled return");
  equity*=1+ret;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,1-equity/peak);
  n++;netR+=t.netR;if(t.netR>0){wins++;profit+=t.netR}else loss-=t.netR;
 }
 return {slots:slots.length,trades:n,netExpectancyR:n?netR/n:null,winRate:n?wins/n:null,profitFactor:loss>0?profit/loss:null,netReturnPct:equity-100,realizedMaxDrawdownPct:100*drawdown};
}
function run(d,snapshots,period){
 const slots=makeSlots(d,snapshots,period);
 const groups=R.costScenarios.map(cost=>{
  const policies=Object.fromEntries(["trend","qullamagiProxy","assetScreen"].map(k=>[k,runPolicy(d,slots,x=>x[k],cost)]));
  const random=[];
  for(let seed=1;seed<=500;seed++){
   const rand=rng(seed);
   random.push(runPolicy(d,slots,x=>{const t=x.u[Math.floor(rand()*x.u.length)];return {ticker:t.ticker,side:SIDE[Math.floor(rand()*2)],risk:t.risk,signalIndex:x.i,signalDate:day(d,x.i),membershipSnapshotId:d.membership[day(d,x.i)].id}},cost).netReturnPct);
  }
  random.sort((a,b)=>a-b);
  for(const p of Object.values(policies))p.percentileVsDart=100*random.filter(x=>x<p.netReturnPct).length/random.length;
  return {costScenario:cost.id,policies,dart:{simulations:500,p05:random[25],median:(random[249]+random[250])/2,p95:random[474],mean:mean(random)}};
 });
 return {status:"EXPLORATORY_ONLY",tradeAuthorization:false,validatedAlpha:false,scope:"OMXS30_COMMON_UNIVERSE",period,slots:slots.length,datasetId:d.provenance.datasetId,groups,limitations:["No independent provenance or snapshot audit","Common entry/stop/time-exit isolates selection; not original strategy-specific SL/TP or leverage","Qullamagi-inspired OMXS30 proxy, not full Large Cap method","Fixed five-session slots, not 3–5 trades/week","Random always participates; cash when other models abstain; compare return and number of trades","Realized drawdown only; not intraday or mark-to-market","Percentile vs random is descriptive, not a significance test; no multiple-testing correction"]};
}
if(require.main===module){
 try{if(!process.argv[2]||!process.argv[3]||!process.argv[4]||!process.argv[5])throw Error("Supply authorized private dataset, frozen snapshot archive, from and to dates");
 const fs=require("node:fs");console.log(JSON.stringify(run(JSON.parse(fs.readFileSync(process.argv[2],"utf8")),JSON.parse(fs.readFileSync(process.argv[3],"utf8")),{from:process.argv[4],to:process.argv[5]}),null,2))}
 catch(e){console.error(JSON.stringify({status:"BLOCKED_DATA",reason:e.message,tradeAuthorization:false}));process.exitCode=2}
}
module.exports={universeAt,snapshotAt,makeSlots,runPolicy,run};
