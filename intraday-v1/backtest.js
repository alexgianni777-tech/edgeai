"use strict";
// AG Invest Intraday Research V1 — backtest only, never sends broker orders.
// Input: historical 5-minute Swedish equities OHLCV CSV. 1x, long-only.
// Conservative same-candle fill assumption: stop is triggered before target.
const fs = require("node:fs");
const {pathToFileURL} = require("node:url");

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Stockholm", year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit", minute:"2-digit", hourCycle:"h23"
});
function localTime(t) {
  const p = Object.fromEntries(clock.formatToParts(new Date(t)).filter(x=>x.type!=="literal").map(x=>[x.type,x.value]));
  return {date:p.year+"-"+p.month+"-"+p.day, minute:+p.hour*60+(+p.minute)};
}
function parseCsv(csv) {
  const lines=csv.trim().split(/\r?\n/).filter(Boolean);
  const expected="timestamp,symbol,open,high,low,close,volume";
  if (!lines.length || lines[0].trim().toLowerCase()!==expected) throw Error("Expected CSV header: "+expected);
  const grouped=new Map();
  for (const [i,line] of lines.slice(1).entries()) {
    const x=line.split(",").map(v=>v.trim());
    if(x.length!==7) throw Error("Invalid CSV column count at line "+(i+2));
    const t=Date.parse(x[0]), symbol=x[1], vals=x.slice(2).map(Number);
    if(!Number.isFinite(t)||!symbol||vals.some(v=>!Number.isFinite(v))) throw Error("Invalid timestamp/symbol/number at line "+(i+2));
    const [open,high,low,close,volume]=vals;
    if(Math.min(open,high,low,close)<=0||volume<0||high<Math.max(open,close)||low>Math.min(open,close)) throw Error("Invalid OHLCV at line "+(i+2));
    if(!grouped.has(symbol)) grouped.set(symbol,[]);
    grouped.get(symbol).push({t,symbol,open,high,low,close,volume});
  }
  for(const [sym,bars] of grouped){
    bars.sort((a,b)=>a.t-b.t);
    for(let i=1;i<bars.length;i++)if(bars[i].t===bars[i-1].t)throw Error("Duplicate timestamp: "+sym);
  }
  return grouped;
}
function ema(bars,n) {
  const out=Array(bars.length).fill(null); if(bars.length<n)return out;
  let s=0;for(let i=0;i<n;i++)s+=bars[i].close;
  out[n-1]=s/n;const a=2/(n+1);
  for(let i=n;i<bars.length;i++)out[i]=a*bars[i].close+(1-a)*out[i-1];
  return out;
}
function atr(bars,n=14){
  const out=Array(bars.length).fill(null);
  const tr=bars.map((b,i)=>i===0?null:Math.max(b.high-b.low,Math.abs(b.high-bars[i-1].close),Math.abs(b.low-bars[i-1].close)));
  let sum=0;for(let i=1;i<bars.length;i++){
    if(i<=n)sum+=tr[i];
    if(i===n)out[i]=sum/n;
    else if(i>n)out[i]=(out[i-1]*(n-1)+tr[i])/n;
  }
  return out;
}
// Reject incomplete or irregular sessions; only full 5-minute data is suitable.
function validSessions(bars){
  const days=new Map();
  for(const b of bars){
    const d=localTime(b.t), arr=days.get(d.date)||[];
    arr.push({...b,minute:d.minute});days.set(d.date,arr);
  }
  const valid=new Set();
  for(const [day,a] of days){
    if(a.length<90||a[0].minute>550||a.at(-1).minute<1040)continue;
    if(a.some((b,i)=>i>0&&(b.t-a[i-1].t>600000||b.t-a[i-1].t<=0)))continue;
    valid.add(day);
  }
  return valid;
}
function candidateEvents(grouped,minTurnover=100000){
  const events=[];
  for(const [symbol,bars] of grouped){
    const slow=ema(bars,50),fast=ema(bars,20),vol=atr(bars,14);
    const complete=validSessions(bars);
    for(let i=60;i<bars.length-1;i++){
      const b=bars[i], n=bars[i+1], now=localTime(b.t), entry=localTime(n.t);
      if(!complete.has(now.date)||entry.date!==now.date||entry.minute<555||entry.minute>990)continue;
      if(!fast[i]||!slow[i]||!vol[i]||!(b.close>fast[i]&&fast[i]>slow[i]))continue;
      const priorHigh=Math.max(...bars.slice(i-10,i).map(x=>x.high));
      if(!(b.close>priorHigh))continue; // fresh breakout
      const atrPct=100*vol[i]/b.close;
      const turnover=bars.slice(i-19,i+1).reduce((s,x)=>s+x.close*x.volume,0)/20;
      if(atrPct<0.30||turnover<minTurnover)continue;
      events.push({symbol,bars,entryIdx:i+1,entryT:n.t,atrPct,signalT:b.t,turnover});
    }
  }
  return events.sort((a,b)=>a.entryT-b.entryT||b.atrPct-a.atrPct||a.symbol.localeCompare(b.symbol));
}
function simulateExit(bars,entryIdx,targetPct,stopPct){
  const entry=bars[entryIdx];if(!entry)throw Error("Missing entry candle");
  const date=localTime(entry.t).date, price=entry.open;
  const stop=price*(1-stopPct),target=price*(1+targetPct);
  for(let k=entryIdx;k<bars.length&&localTime(bars[k].t).date===date;k++){
    const b=bars[k];
    if(k>entryIdx&&b.open<=stop)return {exitT:b.t,exitPrice:b.open,reason:"STOP_GAP"};
    if(k>entryIdx&&b.open>=target)return {exitT:b.t,exitPrice:target,reason:"TARGET_GAP_CAPPED"};
    if(b.low<=stop)return {exitT:b.t,exitPrice:stop,reason:"STOP"};
    if(b.high>=target)return {exitT:b.t,exitPrice:target,reason:"TARGET"};
    const next=bars[k+1];
    if(!next||localTime(next.t).date!==date)
      return {exitT:b.t,exitPrice:b.close,reason:"END_OF_DAY"};
  }
  throw Error("No exit possible");
}
const SETTINGS={
 A:{name:"10 trades, target +1%",limit:10,target:0.01,stop:0.005,allocation:1},
 B:{name:"20 trades, target +0.5%",limit:20,target:0.005,stop:0.005,allocation:0.5}
};
function runBacktest(grouped,configName,options={}){
  const p=SETTINGS[configName];if(!p)throw Error("Unknown strategy");
  const {initialCapital=5000,roundTripCostBps=25,maxDailyLossPct=2,minTurnover=100000}=options;
  if(!(initialCapital>0&&roundTripCostBps>=0&&maxDailyLossPct>0))throw Error("Invalid settings");
  const events=candidateEvents(grouped,minTurnover);
  let equity=initialCapital,peak=equity,maxDrawdown=0,busyUntil=-Infinity;
  let day=null,dayStart=equity,dayNotional=0,tradesToday=0,stoppedDays=0;
  const trades=[],dailyCapMultiple=10;
  for(const ev of events){
    const date=localTime(ev.entryT).date;
    if(date!==day){day=date;dayStart=equity;tradesToday=0;dayNotional=0;}
    if(ev.entryT<=busyUntil||tradesToday>=p.limit||equity<=0)continue;
    if(equity<=dayStart*(1-maxDailyLossPct/100)){stoppedDays++;continue;}
    const notional=equity*p.allocation;
    if(dayNotional+notional>dayStart*dailyCapMultiple+1e-8)continue;
    const exit=simulateExit(ev.bars,ev.entryIdx,p.target,p.stop);
    const entryPrice=ev.bars[ev.entryIdx].open;
    const gross=exit.exitPrice/entryPrice-1;
    const net=gross-roundTripCostBps/10000;
    const pnl=notional*net;
    equity=Math.max(0,equity+pnl);
    dayNotional+=notional;tradesToday++;
    peak=Math.max(peak,equity);
    maxDrawdown=Math.max(maxDrawdown,1-equity/peak);
    busyUntil=exit.exitT;
    trades.push({date,symbol:ev.symbol,entryT:new Date(ev.entryT).toISOString(),
      exitT:new Date(exit.exitT).toISOString(),entryPrice,exitPrice:exit.exitPrice,
      atrPct:ev.atrPct,turnover:ev.turnover,reason:exit.reason,grossPct:gross*100,
      netPct:net*100,notional,pnl,equity});
  }
  const wins=trades.filter(x=>x.pnl>0).length;
  const allDays=new Set([...grouped.values()].flatMap(a=>a.map(b=>localTime(b.t).date)));
  const tradedDays=new Set(trades.map(x=>x.date)).size;
  return {strategy:configName,config:p,initialCapital,endingCapital:equity,
    totalNetProfit:equity-initialCapital,trades:trades.length,winRatePct:trades.length?100*wins/trades.length:null,
    maxDrawdownPct:100*maxDrawdown,daysWithTrades:tradedDays,loadedDates:allDays.size,
    daysWithoutTrades:allDays.size-tradedDays,
    costBps:roundTripCostBps,maxDailyLossPct,tradesLog:trades};
}
function parseArgs(argv){
  const opts={};for(let i=0;i<argv.length;i++){
    if(!argv[i].startsWith("--")||i+1>=argv.length)throw Error("Usage: --csv file [--cost-bps 25] [--capital 5000]");
    opts[argv[i].slice(2)]=argv[++i];
  }return opts;
}
if(require.main===module){
  try{
    const args=parseArgs(process.argv.slice(2));
    if(!args.csv)throw Error("Supply --csv historical_5m.csv");
    const grouped=parseCsv(fs.readFileSync(args.csv,"utf8"));
    const options={initialCapital:Number(args.capital||5000),roundTripCostBps:Number(args["cost-bps"]||25)};
    for(const id of ["A","B"]){
      const {tradesLog,...summary}=runBacktest(grouped,id,options);
      console.log(JSON.stringify(summary,null,2));
      if(args["log-dir"])fs.writeFileSync(require("node:path").join(args["log-dir"],"intraday-"+id+".json"),JSON.stringify(tradesLog,null,2));
    }
    console.log("RESEARCH ONLY. No real orders. Historical results are not predictions.");
  }catch(e){console.error("BACKTEST FAILED: "+e.message);process.exitCode=1;}
}
module.exports={parseCsv,ema,atr,validSessions,candidateEvents,simulateExit,runBacktest,SETTINGS,localTime};
