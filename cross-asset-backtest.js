// Fixed-horizon, next-open breakout research on the cash Nasdaq 100 index.
// Not a tradable instrument return. No futures backtest without contract/roll data.
const {ASSETS}=require("./cross-asset-research");
const COSTS=[0,10,25,50]; // round-trip basis points, sensitivity only
function clean(bars,now){
  const cutoff=now.toISOString().slice(0,10), seen=new Map();
  for(const b of bars){
    const t=new Date(b.t); if(!Number.isFinite(t.getTime())) continue;
    const day=t.toISOString().slice(0,10);
    if(day>=cutoff) continue;
    const {open,high,low,close}=b;
    if(![open,high,low,close].every(v=>Number.isFinite(v)&&v>0)||low>Math.min(open,close)||high<Math.max(open,close)) throw Error("Invalid OHLC: "+day);
    const row={day,open,high,low,close};
    if(seen.has(day)&&JSON.stringify(seen.get(day))!==JSON.stringify(row)) throw Error("Conflicting bar: "+day);
    seen.set(day,row);
  }
  return [...seen.values()].sort((a,b)=>a.day.localeCompare(b.day));
}
function trades(bars,start,end){
  const out=[];
  // Each segment resets exposure; only trades entirely inside its boundaries.
  for(let i=Math.max(start,50);i+6<end;i++){
    const c=bars[i].close, prior=bars.slice(i-20,i);
    const sma=bars.slice(i-49,i+1).reduce((s,b)=>s+b.close,0)/50;
    const side=c>sma&&c>Math.max(...prior.map(b=>b.high))?1:
      c<sma&&c<Math.min(...prior.map(b=>b.low))?-1:0;
    if(!side) continue;
    const entry=bars[i+1],exit=bars[i+6];
    out.push({signal:bars[i].day,entry:entry.day,exit:exit.day,side:side===1?"LONG":"SHORT",gross:side*(exit.open/entry.open-1)});
    i+=5; // next eligible signal may be the exit session close; never overlap.
  }
  return out;
}
function metrics(ts,bps){
  const r=ts.map(t=>t.gross-bps/10000);
  const sum=r.reduce((a,b)=>a+b,0), win=r.filter(x=>x>0),loss=r.filter(x=>x<0);
  let equity=1,peak=1,drawdown=0;
  for(const v of r){equity*=1+v;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,1-equity/peak);}
  return {costBps:bps,trades:r.length,winRate:r.length?win.length/r.length:null,meanNet:r.length?sum/r.length:null,
    profitFactor:loss.length?win.reduce((a,b)=>a+b,0)/-loss.reduce((a,b)=>a+b,0):null,
    compoundedNet:equity-1,closedTradeDrawdown:drawdown};
}
function evaluate(raw,now=new Date()){
  const b=clean(raw,now);
  if(b.length<300) throw Error("Need at least 300 valid daily bars");
  const cut=Math.floor(b.length*.7);
  const train=trades(b,0,cut),holdout=trades(b,cut,b.length);
  return {ticker:ASSETS[0].ticker,mode:"EXPLORATORY_INDEX_PROXY",generatedAt:now.toISOString(),
    rule:"Close outside prior 20-bar range with SMA50 trend; enter next open; exit after five open-to-open sessions; one position; no parameter selection",
    caveats:["Cash index not executable","Unverified session calendar and data gaps","Costs hypothetical; no financing or product effects","Holdout is chronological, not prospective; no inference of proven edge","Drawdown is closed-trade only"],
    training:{from:b[0].day,to:b[cut-1].day,metrics:COSTS.map(c=>metrics(train,c))},
    holdout:{from:b[cut].day,to:b.at(-1).day,metrics:COSTS.map(c=>metrics(holdout,c))},
    trades:{training:train,holdout}};
}
module.exports={clean,trades,metrics,evaluate};
if(require.main===module)require("./data-live").loadBars("^NDX",{years:8}).then(b=>console.log(JSON.stringify(evaluate(b),null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
