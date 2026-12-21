"use strict";
// These are publication cutoffs, not trading signals. Keep the same
// conservative close + settlement buffer used by the data builder.
// Nasdaq Stockholm equity closures. Half days count as sessions.
const seClosed=new Set('2026-01-01 2026-01-06 2026-04-03 2026-04-06 2026-05-01 2026-05-14 2026-06-19 2026-12-24 2026-12-25 2026-12-31 2027-01-01 2027-01-06 2027-03-26 2027-03-29 2027-05-06 2027-06-25 2027-12-24 2027-12-31'.split(' '));
function latestAllowedDate(key, at = new Date()) {
 if (!["SE", "US"].includes(key) || !(at instanceof Date) || !Number.isFinite(at.getTime())) {
   throw new Error("Known market and valid build timestamp required");
 }
 const zone = key === "SE" ? "Europe/Stockholm" : "America/New_York";
 const cutoff = key === "SE" ? 19 * 60 : 17 * 60 + 30;
 const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
   timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
   hour: "2-digit", minute: "2-digit", hourCycle: "h23",
 }).formatToParts(at).map(p => [p.type, p.value]));
 const day = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`);
 if (Number(parts.hour) * 60 + Number(parts.minute) < cutoff) {
   day.setUTCDate(day.getUTCDate() - 1);
 }
 if(key==="SE"){
   const prior=new Date(day);
   while([0,6].includes(prior.getUTCDay()))prior.setUTCDate(prior.getUTCDate()-1);
   if(seClosed.has(prior.toISOString().slice(0,10))){
     while(seClosed.has(prior.toISOString().slice(0,10))||[0,6].includes(prior.getUTCDay()))prior.setUTCDate(prior.getUTCDate()-1);
     return prior.toISOString().slice(0,10);
   }
 }
 return day.toISOString().slice(0, 10);
}

// Retry only bars that genuinely lag the last COMPLETED session. Never
// synthesize missing OHLC and never publish older bars as fresh ones.
const sessionDate=bars=>{
 const t=bars?.at(-1)?.t; if(!t)return null;
 const d=new Date(t);return Number.isNaN(d.getTime())?null:d.toISOString().slice(0,10);
};
async function refreshLagging({universe,indexBars,indexSymbol,expected,loadFn,attempts=2,delay=async()=>{},logger=()=>{}}) {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(expected||""))throw Error("expected completed ISO session date required");
 if(typeof loadFn!=="function")throw Error("loadFn required");
 const completed=bars=>(bars||[]).filter(b=>sessionDate([b])<=expected);
 let currentIndex=completed(indexBars), currentUniverse=Object.fromEntries(Object.entries(universe||{}).map(([tk,bars])=>[tk,completed(bars)]));
 let reloaded=0; const errors=[];
 for(let round=0;round<attempts;round++){
   const lagging=[...Object.entries(currentUniverse).filter(([,bars])=>sessionDate(bars)!==expected).map(([tk])=>tk)];
   if(sessionDate(currentIndex)!==expected)lagging.unshift(indexSymbol);
   if(!lagging.length)break;
   // No mass retry in an exchange outage. When only the equities lag,
   // probe the first symbol before allowing one rate-limited repair pass.
   if(lagging.length>8) {
     if(sessionDate(currentIndex)!==expected || round>0 || lagging.length>30) break;
     await delay(round);
     for(const symbol of lagging){
       try {
         const fresh=completed(await loadFn(symbol));
         if(sessionDate(fresh)!==expected || fresh.length<currentUniverse[symbol].length) break;
         currentUniverse[symbol]=fresh;
         reloaded++;
         await delay(0);
       } catch { errors.push(symbol+" retry failed"); break; }
     }
     logger("[YAHOO_LAG] bounded recovery "+reloaded+"/"+lagging.length);
     break;
   }
   await delay(round);
   logger(`[YAHOO_LAG] ${lagging.length} serier saknar ${expected} – försök ${round+1}/${attempts}`);
   for(const symbol of lagging){
     try{
       const fresh=completed(await loadFn(symbol));
       if(sessionDate(fresh)===expected){
         if(symbol===indexSymbol)currentIndex=fresh;
         else currentUniverse[symbol]=fresh;
         reloaded++;
       } else {
         errors.push(`${symbol} remains ${sessionDate(fresh)||"missing"}; needs ${expected}`);
       }
     }catch(e){errors.push(`${symbol}: ${String(e?.message||e)}`);}
   }
 }
 const stillLagging=Object.entries(currentUniverse).filter(([,bars])=>sessionDate(bars)!==expected).map(([tk])=>tk);
 if(sessionDate(currentIndex)!==expected)stillLagging.unshift(indexSymbol);
 return {universe:currentUniverse,indexBars:currentIndex,stillLagging,reloaded,errors,
   status:stillLagging.length?"DATA_NOT_READY":"CURRENT"};
}
module.exports={latestAllowedDate,sessionDate,refreshLagging};
