"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {rank,simulateLong}=require("./qullamaegi-research");
function days(n){const a=[];let d=new Date("2026-01-02T12:00Z");while(a.length<n){if(d.getUTCDay()!==0&&d.getUTCDay()!==6)a.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1)}return a;}
const sessions=days(150),asOf=sessions.at(-1);
function asset(ticker,segment,drift=0.3){return {ticker,segment,membershipAsOf:asOf,membershipSource:"SYNTHETIC_TEST_ONLY",currency:"SEK",priceBasis:"SPLIT_ADJUSTED_OHLCV",bars:sessions.map((date,i)=>{const c=100+i*drift;return {date,open:c,high:c+1,low:c-1,close:c,volume:100000}})}}
function input(assets,members=assets.map(({ticker,segment})=>({ticker,segment}))){
 return {asOf,sessions,calendarVerified:true,membership:{asOf,source:"SYNTHETIC_TEST_ONLY",verified:true,scope:"NASDAQ_STOCKHOLM_LARGE_CAP",expectedCount:members.length,members},assets};
}
test("complete verified universe ranked; liquidity exclusion is not missing coverage",()=>{
 const a=asset("AAA.ST","LARGE"),b=asset("BBB.ST","LARGE",0.6),d=asset("DDD.ST","LARGE");
 d.bars.forEach(x=>x.volume=1);
 const r=rank(input([a,b,d]));
 assert.deepEqual(r.ranking.map(x=>x.ticker),["BBB.ST","AAA.ST"]);
 assert.equal(r.tradeAuthorization,false);assert.equal(r.validMemberCount,3);
 assert.equal(r.rankingEligible,true);assert.equal(r.excluded[0].reason,"ILLIQUID");
});
test("missing or duplicate member series block top three, retain diagnostics",()=>{
 const a=asset("AAA.ST","LARGE"),b=asset("BBB.ST","LARGE"),c=asset("CCC.ST","LARGE");
 const members=[a,b,c].map(({ticker,segment})=>({ticker,segment}));
 for(const supplied of [[a,b],[a,b,c,c],[a,b,{...c,bars:c.bars.slice(1)}]]){
  const r=rank(input(supplied,members));assert.equal(r.status,"PARTIAL");
  assert.deepEqual(r.ranking,[]);assert.deepEqual(r.watchCandidates,[]);
  assert.equal(r.rankingEligible,false);assert.equal(r.validMemberCount,2);
 }
});
test("unverified calendar, stale membership and wrong segment never produce official ranking",()=>{
 const a=asset("AAA.ST","LARGE"),b=asset("BBB.ST","LARGE"),x=input([a,b]);
 assert.equal(rank({...x,calendarVerified:false}).status,"UNAVAILABLE");
 assert.equal(rank({...x,membership:{...x.membership,verified:false}}).status,"UNAVAILABLE");
 assert.equal(rank({...x,membership:{...x.membership,asOf:sessions.at(-2)}}).status,"UNAVAILABLE");
 assert.equal(rank({...x,membership:{...x.membership,members:[x.membership.members[0]]}}).status,"UNAVAILABLE");
 assert.equal(rank({...x,membership:{...x.membership,scope:"LARGE_MID"}}).status,"UNAVAILABLE");
 assert.equal(rank({...x,membership:{...x.membership,members:[x.membership.members[0],{...x.membership.members[1],segment:"MID"}]}}).status,"UNAVAILABLE");
 const extra=asset("MID.ST","MID");const withExtra=rank({...x,assets:[...x.assets,extra]});assert.equal(withExtra.rankingEligible,true);assert.ok(!withExtra.ranking.some(r=>r.ticker==="MID.ST"));assert.ok(withExtra.excluded.some(r=>r.ticker==="MID.ST"&&r.reason==="OUTSIDE_VERIFIED_UNIVERSE"));
 a.membershipAsOf=sessions.at(-2);assert.equal(rank(x).status,"PARTIAL");
 assert.throws(()=>rank({...x,asOf:sessions.at(-2)}));
});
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
