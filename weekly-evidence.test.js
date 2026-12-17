"use strict";
const assert=require("node:assert/strict");
const {classify,active,audit,study}=require("./weekly-evidence");
assert.equal(classify({expectancy:-.3,profitFactor:.5,n:100},8),"HIGH_RR_AUDIT");
assert.equal(classify({expectancy:0,profitFactor:1,n:200},2),"PAUSED");
assert.equal(classify({expectancy:.08,profitFactor:1.14,n:129},3),"RESEARCH");
const ok={researchStatus:"RESEARCH",validatedEdge:true,eliteQualified:true,barsAgo:0,maxBars:5,rr:3,marketTrendGate:{code:"WITH_MARKET_TREND"}};
assert(active(ok));
for(const bad of [{maxBars:6},{barsAgo:1},{eliteQualified:false},{marketTrendGate:null},{researchStatus:"HIGH_RR_AUDIT",rr:10}]) assert(!active({...ok,...bad}));
assert.equal(audit([{setup:"x",r:10,closedAt:"2026-01-02",loggedAt:"2026-01-03"}])[0].n,0);
for(const d of [1,-1]){
 const bar=(i,c)=>({t:Date.UTC(2026,0,i+1),open:c,high:c+.3,low:c-.3,close:c});
 const idx=Array.from({length:69},(_,i)=>bar(i,200+d*i*.1));
 const b=idx.map((_,i)=>bar(i,200+d*i));
 b[62]=bar(62,200+d*60);
 const run=()=>study({A:b,B:b},idx,"2026-04-01").recent;
 assert.equal(run().n,1);
 assert(run().meanR>0&&run().doubleCostR<run().meanR);
 b[65]=bar(65,200+d*51);
 assert(run().meanR < -1);
 assert.equal(study({A:b},idx,"2026-03-09").recent.n,0);
}
console.log("Weekly evidence checks passed");
