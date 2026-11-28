"use strict";
const assert=require("node:assert/strict");
const {parseCsv,simulateExit,runBacktest,validSessions,localTime}=require("./backtest");
function b(t,o,h,l,c){return {t:Date.parse(t),open:o,high:h,low:l,close:c,volume:10000};}
assert.equal(localTime(Date.parse("2026-11-27T08:00:00Z")).minute,540);
assert.throws(()=>parseCsv("bad header\nx"),/header/);
assert.equal(parseCsv("timestamp,symbol,open,high,low,close,volume\n2026-11-27T08:00:00Z,INVE-B.ST,100,101,99,100,1000").size,1);
const simultaneously=b("2026-11-27T09:00:00Z",100,102,99,101);
assert.equal(simulateExit([simultaneously],0,0.01,0.005).reason,"STOP"); // adverse first
const gap=[b("2026-11-27T09:00:00Z",100,100.1,99.8,100),b("2026-11-27T09:05:00Z",98,99,97,98)];
assert.equal(simulateExit(gap,0,0.01,0.005).exitPrice,98); // no fictitious stop fill
const incomplete=[b("2026-11-27T08:00:00Z",100,100,100,100)];
assert.equal(validSessions(incomplete).size,0);
const result=runBacktest(new Map([["X",incomplete]]),"A",{initialCapital:5000,roundTripCostBps:25});
assert.equal(result.trades,0);
assert.equal(result.endingCapital,5000);
assert.throws(()=>runBacktest(new Map(),"A",{initialCapital:-1}),/settings/);
console.log("PASS: parser, timezone, conservative fills, incomplete-day guard, empty-data/no-trade handling");
