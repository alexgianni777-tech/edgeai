// Independent cross-asset daily research. Does not change the equity engine.
const ASSETS = Object.freeze([
  { name: "Nasdaq 100", ticker: "^NDX", kind: "cash-index", unit: "index points" },
  { name: "Silver", ticker: "SI=F", kind: "futures-proxy", unit: "USD/troy oz" },
  { name: "Gold", ticker: "GC=F", kind: "futures-proxy", unit: "USD/troy oz" },
  { name: "Copper", ticker: "HG=F", kind: "futures-proxy", unit: "USD/lb" },
  { name: "Brent", ticker: "BZ=F", kind: "futures-proxy", unit: "USD/barrel" },
  { name: "WTI", ticker: "CL=F", kind: "futures-proxy", unit: "USD/barrel" },
  { name: "Natural gas", ticker: "NG=F", kind: "futures-proxy", unit: "USD/MMBtu" },
].map(Object.freeze));
const mean = a => a.reduce((s,v)=>s+v,0)/a.length;
const round = v => Number(v.toFixed(5));
function analyze(asset, bars, now = new Date()) {
  const cutoff = now.toISOString().slice(0,10);
  const seen = new Map();
  for (const b of bars) {
    const d = new Date(b.t);
    if (!Number.isFinite(d.getTime())) continue;
    const day = d.toISOString().slice(0,10);
    if (day >= cutoff) continue; // conservative: never use current UTC date
    const {open,high,low,close} = b;
    if (![open,high,low,close].every(v=>Number.isFinite(v)&&v>0) ||
        low>Math.min(open,close) || high<Math.max(open,close)) continue;
    seen.set(day,{day,open,high,low,close});
  }
  const a = [...seen.values()].sort((x,y)=>x.day.localeCompare(y.day));
  const base = {...asset, source:"Yahoo Finance", status:"WATCH", sessionVerified:false,
    rollVerified:false, warning:"Daily research only; session/contract and current price require independent verification. Futures proxy is not spot; roll gaps may distort indicators."};
  const last = a[a.length-1];
  if (!last || a.length < 127) return {...base,status:"INSUFFICIENT_DATA",dataDate:last?.day??null};
  const ageDays=(Date.parse(cutoff)-Date.parse(last.day))/86400000;
  if (ageDays>4) return {...base,status:"STALE",dataDate:last.day,ageDays};
  const c=a.map(b=>b.close), n=c.length, close=last.close;
  const sma20=mean(c.slice(-20)), sma50=mean(c.slice(-50));
  const std=Math.sqrt(mean(c.slice(-20).map(v=>(v-sma20)**2)));
  let gain=0,loss=0,atr=0;
  for(let i=1;i<=14;i++){
    const d=c[i]-c[i-1];
    gain+=Math.max(d,0)/14;loss+=Math.max(-d,0)/14;
    atr+=Math.max(a[i].high-a[i].low,Math.abs(a[i].high-c[i-1]),Math.abs(a[i].low-c[i-1]))/14;
  }
  for(let i=15;i<n;i++){
    const d=c[i]-c[i-1];
    gain=(13*gain+Math.max(d,0))/14;loss=(13*loss+Math.max(-d,0))/14;
    atr=(13*atr+Math.max(a[i].high-a[i].low,Math.abs(a[i].high-c[i-1]),Math.abs(a[i].low-c[i-1])))/14;
  }
  const rsi=loss===0?(gain===0?50:100):100-100/(1+gain/loss);
  const prior=a.slice(-21,-1);
  const high20=Math.max(...prior.map(b=>b.high)),low20=Math.min(...prior.map(b=>b.low));
  const momentum=k=>round(100*(close/c[n-1-k]-1));
  return {...base,dataDate:last.day,ageDays,close, momentumPct:{sessions21:momentum(21),sessions63:momentum(63),sessions126:momentum(126)},
    sma20:round(sma20),sma50:round(sma50),rsi14:round(rsi),atr14:round(atr),atrPct:round(100*atr/close),
    bollinger20:{upper:round(sma20+2*std),middle:round(sma20),lower:round(sma20-2*std)},
    prior20High:high20,prior20Low:low20,trend:close>sma50?"ABOVE_SMA50":close<sma50?"BELOW_SMA50":"AT_SMA50",
    structure:close>high20?"ABOVE_PRIOR_20_HIGH":close<low20?"BELOW_PRIOR_20_LOW":"WITHIN_PRIOR_20_RANGE"};
}
async function scan(loadBars,now=new Date()){
  const out=[];
  for(const asset of ASSETS){
    try {out.push(analyze(asset,await loadBars(asset.ticker,{years:2}),now));}
    catch {out.push({...asset,source:"Yahoo Finance",status:"UNAVAILABLE",sessionVerified:false});}
  }
  return {generatedAt:now.toISOString(),mode:"RESEARCH_ONLY",assets:out};
}
module.exports={ASSETS,analyze,scan};
if(require.main===module){
  scan(require("./data-live").loadBars).then(r=>{
    console.log(JSON.stringify(r,null,2));
    if(r.assets.every(x=>x.status!=="WATCH")) process.exitCode=1;
  }).catch(e=>{console.error(e.message);process.exitCode=1;});
}
