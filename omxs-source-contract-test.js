"use strict";
// Integration regression against a pinned, already published daily report.
// No prices fetched from a provider; never emits the contents of source logs.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {plansFromOmxs}=require("./omxs-quote-plans");
const root=process.argv[2];if(!root)throw Error("Pinned OMXS30 checkout required");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const out=plansFromOmxs({report:read("report-outputs/2026-12-03.txt"),orakletCsv:read("oraklet-candidates.csv"),candidatesCsv:read("candidates-log.csv"),decisionDate:"2026-12-03",expectedDataDate:"2026-12-02"});
assert.equal(out.publicationCurrent,true,out.reason);
assert.equal(out.plans.length,8);
assert.equal(out.plans.filter(p=>p.orakletQualified).length,2);
assert.equal(out.plans.filter(p=>p.direction==="SHORT").length,3);
assert.equal(out.plans.filter(p=>p.ticker==="ASSA-B.ST").length,2);
assert.equal(new Set(out.plans.map(p=>p.ticker+"|"+p.strategy)).size,8);
assert.equal(out.tradeAuthorization,false);
console.log("PASS: actual pinned report: 8 plans, 2 Oraklet qualifications, 3 short plans, alternative strategies retained; no orders.");
