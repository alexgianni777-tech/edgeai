"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),B=require("./dart-benchmark");
function fixture(){
 const tickers=Array.from({length:30},(_,i)=>"S"+i+".ST"),sessions=[],index={},membership={},stocks=Object.fromEntries(tickers.map(t=>[t,{}])),snapshots={};
 let dt=new Date("2024-01-01T00:00Z");
 for(let i=0;i<285;){if(dt.getUTCDay()!==0&&dt.getUTCDay()!==6){
 const date=dt.toISOString().slice(0,10),s={date,openAt:date+"T08:00:00Z",closeAt:date+"T16:30:00Z"};sessions.push(s);membership[date]={id:"synthetic-"+date,source:"synthetic",knownAt:s.openAt,tickers};
 const c=100+i*.1;index[date]={open:c,high:c+1,low:c-1,close:c};for(let k=0;k<30;k++){const a=100+i*(k===29?-.1:.1+k*.003);stocks[tickers[k]][date]={open:a,high:a+1,low:a-1,close:a,volume:1000,dividend:0}}i++}dt.setUTCDate(dt.getUTCDate()+1)}
 for(let i=273;i+5<285;i+=5){const date=sessions[i].date;snapshots[date]={dataAsOf:date,decisionDate:sessions[i+1].date,source:"synthetic",complete:true,generatedAt:date+"T18:00:00Z",ranked:[{ticker:"S0.ST",side:"long"}]}}
 return {d:{schemaVersion:1,universe:"OMXS30_POINT_IN_TIME",provenance:{datasetId:"SYNTHETIC",calendarVerified:true,membershipVerified:true,corporateActionsVerified:true,usageAuthorized:true,calendarSource:"synthetic",membershipSource:"synthetic",priceSource:"synthetic",corporateActionSource:"synthetic",usageEvidence:"synthetic",priceBasis:"SPLIT_ADJUSTED_OHLC_CASH_DIVIDENDS"},sessions,index,membership,stocks},snapshots,period:{from:sessions[273].date,to:sessions[284].date}};
}
test("fixed common slots, reproducible dart, no validation claim",()=>{const {d,snapshots,period}=fixture(),a=B.run(d,snapshots,period),b=B.run(d,snapshots,period);assert.deepEqual(a,b);assert.equal(a.slots,2);assert.equal(a.tradeAuthorization,false);assert.equal(a.groups[0].dart.simulations,500);assert.equal(a.groups[0].policies.assetScreen.trades,2);assert.equal(a.groups[0].policies.qullamagiProxy.trades,0);assert.equal(a.groups[0].policies.qullamagiProxy.netReturnPct,0);assert.equal(a.groups[0].policies.qullamagiProxy.netExpectancyR,null)});
test("missing and future-known snapshots fail closed",()=>{const {d,snapshots,period}=fixture();assert.throws(()=>B.run(d,{},period),/Missing frozen/);snapshots[period.from].generatedAt="2030-01-01T00:00:00Z";assert.throws(()=>B.run(d,snapshots,period),/outside decision window/)});
test("no future prices in ranking; incomplete outcomes rejected",()=>{const {d,snapshots,period}=fixture(),i=273;const a=B.universeAt(d,i);const date=d.sessions[i+1].date;d.stocks["S0.ST"][date]={open:200,high:201,low:199,close:200,volume:1000,dividend:0};assert.deepEqual(B.universeAt(d,i),a);delete d.stocks["S0.ST"][date];assert.throws(()=>B.run(d,snapshots,period),/Missing\/invalid member bar/)});
