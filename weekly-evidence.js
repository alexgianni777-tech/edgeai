"use strict";
const {dailyExit,roundTripCostR}=require("./fill-model");

// Research is not an executable signal. A large target alone cannot reverse a loss.
function classify(m, rr) {
  if (m?.n>=20 && Number.isFinite(m.expectancy) && m.expectancy>=0.005 &&
      Number.isFinite(m.profitFactor) && m.profitFactor>1) return "RESEARCH";
  return Number.isFinite(rr)&&rr>=3 ? "HIGH_RR_AUDIT" : "PAUSED";
}
function active(s){
  return s?.researchStatus==="RESEARCH" && s.validatedEdge===true &&
    s.eliteQualified===true && s.barsAgo===0 && s.maxBars>0 && s.maxBars<=5 &&
    s.rr>=2 && s.marketTrendGate?.code==="WITH_MARKET_TREND";
}
function audit(closed) {
  const groups=new Map();
  for(const x of closed){
    if (!groups.has(x.setup)) groups.set(x.setup,[]);
    groups.get(x.setup).push(x);
  }
  return [...groups].map(([name,rows])=>{
    const clean=rows.filter(x=>Date.parse(x.loggedAt)<Date.parse(x.closedAt)&&Number.isFinite(x.r));
    return {name,n:clean.length,excluded:rows.length-clean.length,
      netR:+clean.reduce((a,x)=>a+x.r,0).toFixed(2)};
  });
}

// Predeclared v1. One position at a time, next open, no parameter selection.
// Historical constituents are today's list. Never promote these estimates to live.
function study(universe,indexBars,asOf){
  const day=b=>new Date(b.t).toISOString().slice(0,10);
  const index=indexBars.filter(b=>day(b)<=asOf);
  const dates=index.map(day);
  const series=Object.entries(universe).sort().map(([symbol,bars])=>{
    const map=new Map(bars.map(b=>[day(b),b]));
    return {symbol,b:dates.map(d=>map.get(d))};
  });
  const sma=(b,i)=>b.slice(i-49,i+1).reduce((a,x)=>a+x.close,0)/50;
  const valid=x=>x&&[x.high,x.low,x.close,x.open].every(y=>Number.isFinite(y)&&y>0)
    &&x.low<=Math.min(x.open,x.close)&&x.high>=Math.max(x.open,x.close);
  const results=[];
  let rejected=0;
  for(let i=63;i+5<index.length;i++){
    const d=Math.sign(index[i].close-sma(index,i));
    if(!d || d*(sma(index,i)-sma(index,i-5))<=0) continue;
    const hits=[];
    for(const {symbol,b} of series){
      if(!b.slice(i-63,i+1).every(valid)) continue;
      const c=b[i].close, p=b[i-1], q=b[i-2];
      if(d*(c-sma(b,i))<=0 || d*(sma(b,i)-sma(b,i-5))<=0)continue;
      if(d>0 ? !(p.close<q.close&&c>p.high&&b[i].low>p.low)
             : !(p.close>q.close&&c<p.low&&b[i].high<p.high))continue;
      const rs=d*(c/b[i-63].close-index[i].close/index[i-63].close);
      if(rs>0) hits.push({symbol,b,rs});
    }
    if(!hits.length)continue;
    const {b,symbol}=hits.sort((a,b)=>b.rs-a.rs)[0];
    const next=b.slice(i+1,i+6);
    if(!next.every(valid)){rejected++;i+=5;continue;}
    const entry=next[0].open,stop=d>0?b[i-1].low:b[i-1].high;
    const risk=d*(entry-stop),target=entry+d*2*risk;
    if(risk<=0||target<=0)continue;
    let exit=next[4].close,held=5;
    for(let j=0;j<5;j++){
      const fill=dailyExit(next[j],d>0?"long":"short",stop,target);
      if(fill){exit=fill.price;held=j+1;break;}
    }
    const gross=d*(exit-entry)/risk, cost=roundTripCostR(entry,exit,risk,0.003);
    results.push({symbol,signal:dates[i],exit:dates[i+held],side:d>0?"long":"short",r:gross-cost,stress:gross-2*cost});
    i+=held-1;
  }
  function stats(rows){
    const avg=k=>rows.length?+(rows.reduce((s,x)=>s+x[k],0)/rows.length).toFixed(4):null;
    return {n:rows.length,meanR:avg("r"),doubleCostR:avg("stress")};
  }
  function fixed(model,params){
    const out=[];
    for(let i=63;i+5<index.length;i++){
      let best=null;
      for(const {symbol,b} of series){
        const history=b.slice(0,i+1);
        if(!history.slice(-64).every(valid))continue;
        const signal=model.latestSignal(history.slice(history.findLastIndex(x=>!valid(x))+1),params,1);
        if(!signal) continue;
        const rs=b[i].close/b[i-63].close;
        if(!best||rs>best.rs)best={symbol,b,signal,rs};
      }
      if(!best)continue;
      const {b,signal}=best, next=b.slice(i+1,i+6);
      if(!next.every(valid)){i+=5;continue;}
      const entry=next[0].open,risk=signal.entryRef-signal.stop;
      if(!(risk>0&&risk<entry))continue;
      let exit=next[4].close,held=5;
      for(let j=0;j<5;j++){
        const f=dailyExit(next[j],"long",entry-risk,entry+risk*params.rrTarget);
        if(f){exit=f.price;held=j+1;break;}
      }
      const cost=roundTripCostR(entry,exit,risk,0.003), gross=(exit-entry)/risk;
      out.push({signal:dates[i],exit:dates[i+held],r:gross-cost,stress:gross-2*cost});
      i+=held-1;
    }
    return {params,earlier:stats(out.filter(x=>x.exit<split)),
      recent:stats(out.filter(x=>x.signal>=split&&x.exit<forward)),
      forward:stats(out.filter(x=>x.signal>=forward))};
  }
  const split="2026-01-01", forward="2026-12-18";
  return {version:1,asOf,status:"RESEARCH_ONLY",rejected,
    breakout:fixed(require("./strategy-breakout"),{lookback:40,atrMult:2.5,rrTarget:1.5}),
    bollinger:fixed(require("./strategy-bollinger"),{bbMult:1.5,atrMult:2,rrTarget:3}),
    earlier:stats(results.filter(x=>x.exit<split)),
    recent:stats(results.filter(x=>x.signal>=split&&x.exit<forward)),
    forward:stats(results.filter(x=>x.signal>=forward)),
    long:stats(results.filter(x=>x.side==="long")),short:stats(results.filter(x=>x.side==="short"))};
}
module.exports={classify,active,audit,study};
