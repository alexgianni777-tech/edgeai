'use strict';
function swingTrendRadar(universe,indexBars,setups,{asOf,marketTrend,expectedTickers}={}){
 const fail=reason=>({version:1,status:"BLOCKED",asOf:asOf??null,reason,stockTrends:[],long:[],short:[],tradeApproved:false,validatedAlpha:false});
 const day=b=>{const d=new Date(b?.t);return Number.isFinite(d.getTime())?d.toISOString().slice(0,10):null};
 const finite=n=>typeof n==="number"&&Number.isFinite(n)&&n>0;
 const valid=b=>[b?.open,b?.high,b?.low,b?.close].every(finite)&&b.high>=Math.max(b.open,b.close,b.low)&&b.low<=Math.min(b.open,b.close);
 const avg=a=>a.reduce((s,n)=>s+n,0)/a.length;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(asOf??"")||!Array.isArray(indexBars)||indexBars.length<55||!Array.isArray(expectedTickers)||!expectedTickers.length||new Set(expectedTickers).size!==expectedTickers.length)return fail("INPUT_OR_COVERAGE_UNKNOWN");
 const ib=indexBars.slice(-55),dates=ib.map(day);
 if(dates.at(-1)!==asOf||dates.some((d,i)=>!d||(i>0&&d<=dates[i-1]))||!ib.every(valid))return fail("INDEX_SESSION_OR_OHLC_INVALID");
 const stockTrends=[];
 for(const ticker of expectedTickers){
  const b=universe?.[ticker]?.slice(-55);
  if(!Array.isArray(b)||b.length!==55||b.some((x,i)=>day(x)!==dates[i]||!valid(x)))return fail("INCOMPLETE_OR_INVALID_STOCK_SERIES:"+ticker);
  const c=b.map(x=>x.close),close=c.at(-1),ma20=avg(c.slice(-20)),ma50=avg(c.slice(-50)),prev20=avg(c.slice(-25,-5));
  const ret20=close/c.at(-21)-1;
  const rs20=ret20-(ib.at(-1).close/ib.at(-21).close-1);
  const trend=close>ma20&&ma20>ma50&&ma20>prev20&&ret20>0?"BULLISH":close<ma20&&ma20<ma50&&ma20<prev20&&ret20<0?"BEARISH":"NEUTRAL";
  stockTrends.push({ticker,trend,close,ma20,ma50,ret20,rs20,high:b.at(-1).high,low:b.at(-1).low});
 }
 const plans=[],rejected=[];
 const conflict=new Set();const byTicker=new Map();
 for(const s of setups??[]){if(s.barsAgo!==0||day({t:s.signalT})!==asOf||!["long","short"].includes(s.dir))continue;if(!byTicker.has(s.ticker))byTicker.set(s.ticker,new Set());byTicker.get(s.ticker).add(s.dir);}
 for(const [ticker,dirs] of byTicker)if(dirs.size>1)conflict.add(ticker);
 for(const s of setups??[]){
  const t=stockTrends.find(x=>x.ticker===s.ticker);
  if(!t||s.barsAgo!==0||day({t:s.signalT})!==asOf)continue;
  const reject=reason=>rejected.push({ticker:s.ticker,setup:s.setup,reason});
  if(conflict.has(s.ticker)){reject("CONFLICTING_FRESH_SETUPS");continue}
  if(!((s.dir==="long"&&t.trend==="BULLISH")||(s.dir==="short"&&t.trend==="BEARISH"))){reject("STOCK_TREND_MISMATCH");continue}
  if(![s.entry,s.stop,s.target].every(finite)||Math.abs(s.entry-t.close)>0.011){reject("LEVELS_OR_REFERENCE_INVALID");continue}
  const long=s.dir==="long",entryTrigger=long?t.high:t.low;
  if(!(long?s.stop<s.entry&&s.entry<s.target&&s.stop<entryTrigger&&entryTrigger<s.target:s.target<s.entry&&s.entry<s.stop&&s.target<entryTrigger&&entryTrigger<s.stop)){reject("TRIGGER_OUTSIDE_PLAN");continue}
  const rr=Math.abs(s.target-entryTrigger)/Math.abs(entryTrigger-s.stop);
  if(rr<1.5){reject("RR_AT_TRIGGER_BELOW_1_5");continue}
  const maxEntry=long?(s.target+1.5*s.stop)/2.5:null,minEntry=long?null:(s.target+1.5*s.stop)/2.5;
  plans.push({ticker:s.ticker,direction:s.dir,stockTrend:t.trend,setup:s.setup,reference:s.entry,entryTrigger,stop:s.stop,target:s.target,rrAtTrigger:rr,maxEntry,minEntry,maxSessions:5,sourceMaxBars:s.maxBars??null,rs20:t.rs20,marketContext:marketTrend?.regime??"UNKNOWN",marketAligned:marketTrend?.status==="OK"&&marketTrend?.asOf===asOf&&(long?marketTrend.regime==="BULLISH":marketTrend.regime==="BEARISH"),status:"WATCH_TRIGGER",evidenceStatus:"UNTESTED_OVERLAY",tradeApproved:false});
 }
 const rank=side=>{const seen=new Set();return plans.filter(p=>p.direction===side).sort((a,b)=>Number(b.marketAligned)-Number(a.marketAligned)|| (side==="long"?b.rs20-a.rs20:a.rs20-b.rs20)||b.rrAtTrigger-a.rrAtTrigger||a.ticker.localeCompare(b.ticker)).filter(p=>{if(seen.has(p.ticker))return false;seen.add(p.ticker);return true}).slice(0,3)};
 return {version:1,status:"WATCH_ONLY",asOf,stockTrends,long:rank("long"),short:rank("short"),rejected,conflicts:[...conflict],tradeApproved:false,validatedAlpha:false,note:"New untested five-session overlay. Entry trigger is previous completed daily high/low; confirm actual break and price separately. Source SL/TP unchanged, not five-day calibrated. No leverage or orders."};
}
module.exports={swingTrendRadar};
