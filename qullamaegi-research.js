"use strict";
// Independent research. No network, no orders, no production signal integration.
const WINDOWS = [21,63,126];
const mean = a=>a.reduce((s,x)=>s+x,0)/a.length;
const finite = x=>typeof x==="number"&&Number.isFinite(x);
const dateOK = d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+"T12:00:00Z"))&&new Date(d+"T12:00:00Z").toISOString().slice(0,10)===d;
function validBar(b){return b&&dateOK(b.date)&&[b.open,b.high,b.low,b.close,b.volume].every(finite)&&b.low>0&&b.open>=b.low&&b.close>=b.low&&b.high>=Math.max(b.open,b.close)&&b.volume>=0;}
function calendarOK(s){return Array.isArray(s)&&s.length>=127&&s.every((d,i)=>dateOK(d)&&(!i||d>s[i-1]));}
function rank({asOf,sessions,calendarVerified=false,membership,assets,minTurnoverSEK=5000000}={}){
 if(!calendarOK(sessions)||sessions.at(-1)!==asOf||!Array.isArray(assets)||!finite(minTurnoverSEK)||minTurnoverSEK<=0) throw Error("Verified common session calendar and inputs required");
 const validTicker=t=>typeof t==="string"&&/^[A-Z0-9-]+\.ST$/.test(t);
 const sourceOK=s=>typeof s==="string"&&s.trim().length>0;
 const unavailable=reason=>({asOf,status:"UNAVAILABLE",reason,rankingEligible:false,ranking:[],watchCandidates:[],diagnosticRows:[],excluded:[],expectedMemberCount:null,validMemberCount:0,tradeAuthorization:false});
 if(calendarVerified!==true||membership?.verified!==true||membership.scope!=="NASDAQ_STOCKHOLM_LARGE_CAP"||membership.asOf!==asOf||!sourceOK(membership.source)||!Array.isArray(membership.members)||!membership.members.length||membership.expectedCount!==membership.members.length||membership.members.some(x=>!validTicker(x?.ticker)||x.segment!=="LARGE"))return unavailable("UNVERIFIED_UNIVERSE_OR_CALENDAR");
 const expected=new Map(membership.members.map(x=>[x.ticker,x.segment]));
 if(expected.size!==membership.members.length)return unavailable("DUPLICATE_MEMBERS");
 const rows=[],excluded=[],seen=new Set(),covered=new Set();
 const counts=new Map();for(const a of assets)counts.set(a?.ticker,(counts.get(a?.ticker)||0)+1);
 for(const a of assets){
  const ticker=a?.ticker;
  const reject=reason=>excluded.push({ticker:ticker||null,reason});
  if(!validTicker(ticker)||seen.has(ticker)||counts.get(ticker)!==1){reject("INVALID_OR_DUPLICATE_TICKER");continue;}
  if(!expected.has(ticker)||expected.get(ticker)!==a.segment){reject("OUTSIDE_VERIFIED_UNIVERSE");continue;}
  seen.add(ticker);
  if(a.segment!=="LARGE"||a.membershipAsOf!==asOf||a.membershipSource!==membership.source||a.currency!=="SEK"||a.priceBasis!=="SPLIT_ADJUSTED_OHLCV"){reject("UNVERIFIED_MEMBERSHIP_OR_PRICE_BASIS");continue;}
  const b=a.bars;
  if(!Array.isArray(b)||b.length!==sessions.length||!b.every((v,i)=>validBar(v)&&v.date===sessions[i])){reject("MISSING_OR_INVALID_SESSIONS");continue;}
  covered.add(ticker);
  const n=b.length-1,c=b[n].close,cl=b.map(x=>x.close);
  const prior20=b.slice(-21,-1),prior10=b.slice(-11,-1);
  const turnover=mean(prior20.map(v=>v.close*v.volume)),avVol=mean(prior20.map(v=>v.volume));
  if(turnover<minTurnoverSEK||avVol<=0||b[n].volume<=0){reject("ILLIQUID");continue;}
  const ret=WINDOWS.map(w=>100*(c/b[n-w].close-1));
  const sma=w=>mean(cl.slice(-w));
  const atr=mean(b.slice(-14).map((v,i)=>{const prev=b[n-14+i].close;return Math.max(v.high-v.low,Math.abs(v.high-prev),Math.abs(v.low-prev));}));
  const breakoutLevel=Math.max(...prior10.map(v=>v.high));
  const range=Math.max(...prior10.map(v=>v.high))-Math.min(...prior10.map(v=>v.low));
  const trend=c>sma(20)&&sma(20)>sma(50);
  const tightBase=atr>0&&range/atr<=5;
  const breakout=c>breakoutLevel&&b[n].volume>1.5*avVol;
  rows.push({ticker,segment:a.segment,asOf,returnsPct:{m1:ret[0],m3:ret[1],m6:ret[2]},score:0.2*ret[0]+0.35*ret[1]+0.45*ret[2],atrPct:100*atr/c,averageTurnoverSEK:turnover,volumeRatio:b[n].volume/avVol,breakoutLevel,trend,tightBase,breakout,status:trend&&tightBase&&breakout?"RESEARCH_BREAKOUT":"RESEARCH_WATCH",tradeAuthorization:false});
 }
 rows.sort((a,b)=>b.score-a.score||a.ticker.localeCompare(b.ticker));
 for(const ticker of expected.keys())if(!counts.has(ticker))excluded.push({ticker,reason:"MISSING_MEMBER_SERIES"});
 const coverageComplete=covered.size===expected.size;
 const rankingEligible=coverageComplete&&rows.length>0;
 return {asOf,status:!coverageComplete?"PARTIAL":rankingEligible?"RESEARCH_ONLY":"NO_ELIGIBLE_ASSETS",supplied:assets.length,expectedMemberCount:expected.size,validMemberCount:covered.size,coverageComplete,rankingEligible,ranking:rankingEligible?rows:[],watchCandidates:rankingEligible?rows.slice(0,3):[],diagnosticRows:rows.map(x=>({...x})),excluded,tradeAuthorization:false,scoreMeaning:"Weighted own-price momentum; not relative index return, probability or validated alpha"};
}
// Long-only exit research. Entry at actual provided next-session open, no
// target cap. Stop gap fills at open; otherwise intraday stop at level.
// Trailing SMA calculated AFTER close, active from next session only.
// Open positions at end are censored, not fabricated winning exits.
function simulateLong({history,forward,initialStop,trailDays=10,costBpsPerSide=15}={}){
 if(!Array.isArray(history)||history.length<20||!Array.isArray(forward)||!forward.length||![10,20].includes(trailDays)||!finite(initialStop)||initialStop<=0||!finite(costBpsPerSide)||costBpsPerSide<0||costBpsPerSide>=10000)throw Error("Invalid exit study inputs");
 const all=[...history,...forward];
 if(!all.every((v,i)=>validBar(v)&&(!i||v.date>all[i-1].date)))throw Error("Invalid chronological bars");
 const entry=forward[0].open,risk=entry-initialStop;
 if(risk<=0)return {status:"SKIP_GAP_BELOW_INITIAL_STOP",tradeAuthorization:false};
 const closes=history.map(v=>v.close);let stop=initialStop;
 for(const b of forward){
  const fill=b.open<=stop?b.open:b.low<=stop?stop:null;
  if(fill!==null){const net=fill*(1-costBpsPerSide/10000)-entry*(1+costBpsPerSide/10000);
   return {status:"CLOSED",entry,initialStop,exit:fill,exitDate:b.date,reason:b.open<=stop?"GAP_STOP":"STOP",netR:net/risk,tradeAuthorization:false};}
  closes.push(b.close);
  if(b.close>entry)stop=Math.max(stop,Math.min(b.close,mean(closes.slice(-trailDays))));
 }
 return {status:"OPEN_CENSORED",entry,initialStop,lastStop:stop,netR:null,tradeAuthorization:false};
}
module.exports={rank,simulateLong};
