"use strict";
// Read-only price overlay; NEVER writes daily strategy data or places orders.
// A recent provider timestamp is not a guarantee of executable market prices.
const {tickersForSession,stockholmDecisionDate}=require("./omxs30-universe");
const fs=require("node:fs");
const {plansFromOmxs}=require("./omxs-quote-plans");
const positive=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const timestamp=x=>x instanceof Date?x:typeof x==="string"&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(x)?new Date(x):null;
function normalizeQuote(ticker,q,{now=new Date(),maxAgeSeconds=300}={}){
 const fail=reason=>({ticker,status:"UNAVAILABLE",reason,tradeAuthorization:false});
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!positive(maxAgeSeconds))throw Error("Invalid clock or age threshold");
 if(!q||q.symbol!==ticker||q.currency!=="SEK"||q.quoteType!=="EQUITY"||q.exchangeTimezoneName!=="Europe/Stockholm"||!positive(q.regularMarketPrice))return fail("IDENTITY_CURRENCY_OR_PRICE");
 const at=timestamp(q.regularMarketTime);
 if(!at||!Number.isFinite(at.getTime()))return fail("MISSING_PROVIDER_TIMESTAMP");
 const age=(now-at)/1000,day=stockholmDecisionDate(at),decisionDate=stockholmDecisionDate(now);
 if(age<0)return fail("FUTURE_PROVIDER_TIMESTAMP");
 const delay=finite(q.exchangeDataDelayedBy)&&q.exchangeDataDelayedBy>=0?q.exchangeDataDelayedBy:null;
 const high=positive(q.regularMarketDayHigh)?q.regularMarketDayHigh:null;
 const low=positive(q.regularMarketDayLow)?q.regularMarketDayLow:null;
 const rangeOK=high!==null&&low!==null&&high>=q.regularMarketPrice&&low<=q.regularMarketPrice;
 const prev=positive(q.regularMarketPreviousClose)?q.regularMarketPreviousClose:null;
 const status=day!==decisionDate?"PREVIOUS_SESSION":q.marketState!=="REGULAR"?"MARKET_NOT_REGULAR":age>maxAgeSeconds?"STALE":delay===null?"DELAY_UNKNOWN":delay>0?"DELAYED":!rangeOK?"RANGE_UNVERIFIED":"RECENT";
 return {ticker,status,source:"Yahoo Finance",quoteAt:at.toISOString(),checkedAt:now.toISOString(),quoteDate:day,decisionDate,ageSeconds:Math.floor(age),reportedDelayMinutes:delay,marketState:q.marketState??null,price:q.regularMarketPrice,dayHigh:rangeOK?high:null,dayLow:rangeOK?low:null,previousClose:prev,changePct:prev?100*(q.regularMarketPrice/prev-1):null,tradeAuthorization:false};
}
function comparePlan(plan,q,{dataAsOf,decisionDate,publicationCurrent}={}){
 const base={ticker:plan?.ticker,source:plan?.source??null,strategy:plan?.strategy??null,orakletQualified:plan?.orakletQualified===true,direction:plan?.direction,reference:plan?.entry,stop:plan?.stop,target:plan?.target,dataAsOf,tradeAuthorization:false};
 const unavailable=reason=>({...base,status:"REVIEW_REQUIRED",reason,rr:null});
 if(!plan||!q||plan.ticker!==q.ticker||!["LONG","SHORT"].includes(plan.direction)||![plan.entry,plan.stop,plan.target].every(positive))return unavailable("INVALID_PLAN_OR_QUOTE");
 const long=plan.direction==="LONG";
 if(!(long?plan.stop<plan.entry&&plan.entry<plan.target:plan.target<plan.entry&&plan.entry<plan.stop))return unavailable("INVALID_LEVEL_ORDER");
 if(publicationCurrent!==true||typeof dataAsOf!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(dataAsOf)||typeof decisionDate!=="string"||dataAsOf>=decisionDate||q.decisionDate!==decisionDate||q.quoteDate!==decisionDate)return unavailable("SESSION_MISMATCH");
 if(q.status!=="RECENT"||![q.price,q.dayHigh,q.dayLow].every(positive))return unavailable("QUOTE_"+q.status);
 const stopTouched=long?q.dayLow<=plan.stop:q.dayHigh>=plan.stop;
 const targetTouched=long?q.dayHigh>=plan.target:q.dayLow<=plan.target;
 // Session range is NOT execution history. Both extremes may have occurred before entry.
 if(stopTouched||targetTouched)return {...base,price:q.price,quoteAt:q.quoteAt,status:stopTouched&&targetTouched?"BOTH_LEVELS_TOUCHED":stopTouched?"STOP_LEVEL_TOUCHED":"TARGET_LEVEL_TOUCHED",reason:"Session range only; sequence and actual fill unknown; new review required",rr:null};
 const risk=long?q.price-plan.stop:plan.stop-q.price;
 const reward=long?plan.target-q.price:q.price-plan.target;
 if(!(risk>0&&reward>0))return unavailable("PRICE_OUTSIDE_PLAN");
 return {...base,price:q.price,quoteAt:q.quoteAt,status:"WATCH",riskPct:100*risk/q.price,rewardPct:100*reward/q.price,rr:reward/risk,reason:"Theoretical gross R/R, not a confirmed entry or net execution result"};
}
function plansFromDaily(d,day){
 const m=d?.markets?.SE,p=d?.publication?.SE;
 if(d?.scopeDecisionDate!==day||p?.current!==true||p.status!=="CURRENT"||m?.dataAsOf!==p.dataAsOf||p.dataAsOf!==p.expected||!(p.dataAsOf<day))return {dataAsOf:m?.dataAsOf??null,publicationCurrent:false,plans:[]};
 const eligible=new Set(tickersForSession(day));
 const plans=[];
 for(const side of ["long","short"])for(const x of m.ideaRadar?.[side]??[]){
  if(eligible.has(x.ticker)&&x.direction===side)plans.push({ticker:x.ticker,source:"EdgeAI",direction:side.toUpperCase(),entry:x.entry,stop:x.stop,target:x.target});
 }
 return {dataAsOf:m.dataAsOf,publicationCurrent:true,plans};
}
async function collect({quote,now=()=>new Date(),daily,omxs,selectedTickers,maxAgeSeconds=300}={}){
 if(typeof quote!=="function")throw Error("Quote provider required");
 const day=stockholmDecisionDate(now()),universe=tickersForSession(day);
 const tickers=selectedTickers??universe;
 if(!Array.isArray(tickers)||new Set(tickers).size!==tickers.length||!tickers.every(t=>universe.includes(t)))throw Error("Only unique OMXS30 constituent symbols allowed");
 const rows=[];
 for(const ticker of tickers){
  try{const q=await quote(ticker);rows.push(normalizeQuote(ticker,q,{now:now(),maxAgeSeconds}));}
  catch{rows.push({ticker,status:"UNAVAILABLE",reason:"PROVIDER_ERROR",tradeAuthorization:false});}
 }
 const ctx=plansFromDaily(daily,day);
 const other=omxs?plansFromOmxs({...omxs,decisionDate:day,expectedDataDate:ctx.publicationCurrent?ctx.dataAsOf:null}):{publicationCurrent:false,plans:[],reason:"OMXS30_INPUT_NOT_SUPPLIED"};
 const comparisons=[...ctx.plans,...other.plans].filter(p=>tickers.includes(p.ticker)).map(p=>comparePlan(p,rows.find(q=>q.ticker===p.ticker),{...ctx,decisionDate:day}));
 return {source:"Yahoo Finance",decisionDate:day,checkedAt:now().toISOString(),dataAsOf:ctx.dataAsOf,publicationCurrent:ctx.publicationCurrent,requested:tickers.length,recent:rows.filter(x=>x.status==="RECENT").length,quotes:rows,omxsPublicationCurrent:other.publicationCurrent,omxsReason:other.reason??null,comparisons,tradeAuthorization:false};
}
async function main(){
 // Explicit operator opt-in only AFTER confirming provider terms / data entitlement.
 // No scheduled retrieval or public price publication. stdout is local, never commit it.
 if(process.env.AG_QUOTE_PROVIDER_AUTHORIZED!=="true")throw Error("Live retrieval disabled; verify data usage rights before opting in.");
 const mod=require("yahoo-finance2"),YF=mod.default||mod.YahooFinance||mod;
 const yf=typeof YF==="function"?new YF():YF;
 const daily=JSON.parse(fs.readFileSync(require("node:path").join(__dirname,"public/data.json"),"utf8"));
 const selectedTickers=process.argv.length>2?process.argv.slice(2):undefined;
 const paths=["AG_OMXS_REPORT","AG_OMXS_ORAKLET_CSV","AG_OMXS_CANDIDATES_CSV"].map(k=>process.env[k]);
 if(paths.some(Boolean)&&!paths.every(Boolean))throw Error("Supply all three local OMXS30 source files together");
 const omxs=paths.every(Boolean)?{report:fs.readFileSync(paths[0],"utf8"),orakletCsv:fs.readFileSync(paths[1],"utf8"),candidatesCsv:fs.readFileSync(paths[2],"utf8")}:undefined;
 const result=await collect({quote:async t=>{await new Promise(r=>setTimeout(r,350));return yf.quote(t)},daily,omxs,selectedTickers});
 console.log(JSON.stringify(result,null,2));
 if(result.quotes.every(q=>q.status==="UNAVAILABLE"))process.exitCode=2;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={normalizeQuote,comparePlan,plansFromDaily,collect};
