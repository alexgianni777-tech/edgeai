"use strict";
const { ASSETS, analyze } = require("./cross-asset-research");
const membership = require("./cross-asset-ndx.json");
const ndxStocks = membership.tickers.map(ticker => ({ticker, name:ticker, kind:"ndx-equity", unit:"USD/share"}));
const universe = [...ASSETS, ...ndxStocks];
const source = "Yahoo Finance";
const unavailable = (asset, status = "UNAVAILABLE") => ({...asset, source, status, dataDate:null});
if (new Set(universe.map(a=>a.ticker)).size!==universe.length ||
    ndxStocks.length!==101 || ndxStocks.some(a=>!/^[A-Z]{1,6}$/.test(a.ticker)))
  throw Error("Invalid Nasdaq-100 membership snapshot");
function membershipActive(now) {
  const d=now.toISOString().slice(0,10);
  return d>=membership.asOf && d<membership.reviewBefore;
}
function makeBoard(now, assets) {
  return {version:1, mode:"RESEARCH_ONLY", generatedAt:now.toISOString(),
    membership:{...membership, tickers:undefined}, assets};
}
function emptyBoard(now) {
  return makeBoard(now, universe.map(a=>unavailable(a, a.kind==="ndx-equity"&&!membershipActive(now)?"MEMBERSHIP_REVIEW":"UNAVAILABLE")));
}
async function scanBoard(loadBars, now = new Date(), wait=ms=>new Promise(r=>setTimeout(r,ms))) {
  if(typeof loadBars!=="function") throw Error("Missing price provider");
  const board=emptyBoard(now);
  // Batches cap concurrent requests; a failed symbol never vanishes from coverage.
  for(let i=0;i<universe.length;i+=4){
    const batch=universe.slice(i,i+4);
    await Promise.all(batch.map(async(a,j)=>{
      if(board.assets[i+j].status==="MEMBERSHIP_REVIEW") return;
      try{
        const bars=await loadBars(a.ticker,{years:1});
        board.assets[i+j]=analyze(a,bars,now);
      }catch{ /* no stale or invented prices on failed symbols */ }
    }));
    if(i+4<universe.length) await wait(400);
  }
  const benchmark=board.assets.find(a=>a.ticker==="^NDX"&&a.status==="WATCH");
  board.assets=board.assets.map(a=>{
    if(a.kind!=="ndx-equity"||a.status!=="WATCH"||a.dataDate===benchmark?.dataDate) return a;
    return {...unavailable(ndxStocks.find(x=>x.ticker===a.ticker),"DATE_MISMATCH"),dataDate:a.dataDate};
  });
  return board;
}
function validateBoard(board){
  if(board?.version!==1||board.mode!=="RESEARCH_ONLY"||!Number.isFinite(Date.parse(board.generatedAt))||
     !Array.isArray(board.assets)||board.assets.length!==universe.length||
     board.membership?.asOf!==membership.asOf||board.membership?.reviewBefore!==membership.reviewBefore||
     board.membership?.source!==membership.source) return false;
  const expected=new Map(universe.map(a=>[a.ticker,a.kind]));
  return board.assets.every(a=>{
    if(!a||!expected.has(a.ticker)||expected.get(a.ticker)!==a.kind) return false;
    expected.delete(a.ticker);
    if(!["WATCH","STALE","INSUFFICIENT_DATA","UNAVAILABLE","MEMBERSHIP_REVIEW","DATE_MISMATCH"].includes(a.status)) return false;
    if(a.status!=="WATCH") return a.close==null;
    return /^\d{4}-\d{2}-\d{2}$/.test(a.dataDate) && a.dataDate < board.generatedAt.slice(0,10) &&
      Number.isFinite(a.close) && a.close>0 && a.sessionVerified===false &&
      [a.rsi14,a.atrPct,a.momentumPct?.sessions21,a.momentumPct?.sessions63,a.momentumPct?.sessions126].every(Number.isFinite);
  });
}
module.exports={universe,emptyBoard,scanBoard,validateBoard};
if(require.main===module){
  scanBoard(require("./data-live").loadBars).then(board=>{
    if(!validateBoard(board)||!board.assets.some(a=>a.status==="WATCH")) throw Error("No usable cross-asset snapshot");
    process.stdout.write(JSON.stringify(board,null,2)+"\n");
    console.error("Cross-asset WATCH coverage: "+board.assets.filter(a=>a.status==="WATCH").length+"/"+board.assets.length);
  }).catch(e=>{console.error(e.message);process.exitCode=1;});
}
