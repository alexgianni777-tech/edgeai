"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {rank,simulateLong}=require("./qullamaegi-research");
function days(n){const a=[];let d=new Date("2026-01-02T12:00Z");while(a.length<n){if(d.getUTCDay()!==0&&d.getUTCDay()!==6)a.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1)}return a;}
const sessions=days(150),asOf=sessions.at(-1);
function asset(ticker,segment,drift=0.3){return {ticker,segment,membershipAsOf:asOf,membershipSource:"SYNTHETIC_TEST_ONLY",currency:"SEK",priceBasis:"SPLIT_ADJUSTED_OHLCV",bars:sessions.map((date,i)=>{const c=100+i*drift;return {date,open:c,high:c+1,low:c-1,close:c,volume:100000}})}}
test("both segments ranked, no order authority, liquidity and missing sessions excluded",()=>{
 const a=asset("AAA.ST","LARGE"),b=asset("BBB.ST","MID",0.6),c=asset("CCC.ST","MID"),d=asset("DDD.ST","LARGE");
 c.bars.pop();d.bars.forEach(x=>x.volume=1);
 const r=rank({asOf,sessions,assets:[a,b,c,d]});
 assert.deepEqual(r.ranking.map(x=>x.ticker),["BBB.ST","AAA.ST"]);assert.equal(r.tradeAuthorization,false);
 assert.deepEqual(r.excluded.map(x=>x.reason),["MISSING_OR_INVALID_SESSIONS","ILLIQUID"]);
});
test("no invented results, stale membership excluded",()=>{const a=asset("AAA.ST","LARGE");a.membershipAsOf=sessions.at(-2);assert.equal(rank({asOf,sessions,assets:[a]}).status,"NO_VERIFIED_INPUT");assert.throws(()=>rank({asOf:sessions.at(-2),sessions,assets:[]}));});
test("gap below stop skips entry, later gap loss is not clipped to 1R",()=>{
 const dates=days(23),history=dates.slice(0,20).map(date=>({date,open:100,high:101,low:99,close:100,volume:10000}));
 const bar=(i,o,l,c)=>({date:dates[i],open:o,high:Math.max(o,c)+1,low:l,close:c,volume:10000});
 assert.equal(simulateLong({history,forward:[bar(20,90,89,90)],initialStop:95}).status,"SKIP_GAP_BELOW_INITIAL_STOP");
 const r=simulateLong({history,forward:[bar(20,100,99,100),bar(21,90,89,90)],initialStop:95,costBpsPerSide:0});
 assert.equal(r.exit,90);assert.equal(r.netR,-2);
});
test("uncapped winner and censored open position; trail only active next day",()=>{
 const dates=days(33),history=dates.slice(0,20).map(date=>({date,open:100,high:101,low:99,close:100,volume:10000}));
 const forward=dates.slice(20,32).map((date,i)=>({date,open:100+i*5,high:106+i*5,low:99+i*5,close:105+i*5,volume:10000}));
 const r=simulateLong({history,forward,initialStop:95,costBpsPerSide:0});
 assert.equal(r.status,"OPEN_CENSORED");assert.equal(r.netR,null);
 const closed=simulateLong({history,forward:[...forward,{date:dates[32],open:135,high:136,low:134,close:135,volume:10000}],initialStop:95,costBpsPerSide:0});
 assert.equal(closed.status,"CLOSED");assert.ok(closed.netR>4);
});
