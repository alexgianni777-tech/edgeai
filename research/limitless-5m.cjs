// Operation Limitless v1 — research only, no live signals or leverage.
// Node: node limitless-5m.cjs --self-test OR node limitless-5m.cjs sessions.json YYYY-MM-DD
// Input: [{symbol,date,complete:true,bars:[{t,o,h,l,c,v}]}]. Caller must verify exchange calendar, full session, quoted prices and point-in-time universe. Date is exchange-local YYYY-MM-DD. No overnight positions. Costs are round-trip fraction of average traded price; no borrowing model.
function barExit(b,d,s,t){
 if(d*(b.o-s)<=0)return {price:b.o,reason:"STOP_GAP"};
 if(d*(b.o-t)>=0)return {price:t,reason:"TARGET_GAP_CONSERVATIVE"};
 if(d===1?b.l<=s:b.h>=s)return {price:s,reason:"STOP"};
 if(d===1?b.h>=t:b.l<=t)return {price:t,reason:"TARGET"};
 return null;
}
function simulate(sessions, holdoutStart, costs=[0.001,0.0025,0.005]){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(holdoutStart))throw Error("Explicit holdout date required");
  const names=["BB_REENTRY","BB_RANGE","MACD_CROSS","MACD_TREND"], trades=[], rejected=[];
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  const ema=(a,n)=>{let v=a[0];return a.map(x=>v+=2/(n+1)*(x-v))};
  const seen=new Set();
  for(const s of sessions){
    const b=s.bars, key=s.symbol+"|"+s.date;
    if(seen.has(key))throw Error("Duplicate session "+key);seen.add(key);
    if(!s.complete||!s.symbol||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Array.isArray(b)||b.length<40||b.some((x,i)=>![x.o,x.h,x.l,x.c,x.v].every(Number.isFinite)||x.l<=0||x.h<Math.max(x.o,x.c,x.l)||x.l>Math.min(x.o,x.c)||x.v<0||!Number.isFinite(Date.parse(x.t))||(i>0&&Date.parse(x.t)-Date.parse(b[i-1].t)!==300000))){rejected.push(key);continue;}
    const closes=b.map(x=>x.c), f=ema(closes,12), slow=ema(closes,26), macd=f.map((x,i)=>x-slow[i]), sig=ema(macd,9);
    const tr=b.map((x,i)=>Math.max(x.h-x.l,i?Math.abs(x.h-b[i-1].c):0,i?Math.abs(x.l-b[i-1].c):0));
    const bands=closes.map((_,i)=>{if(i<19)return null;let a=closes.slice(i-19,i+1),m=mean(a),sd=Math.sqrt(mean(a.map(v=>(v-m)**2)));return {m,l:m-2*sd,u:m+2*sd}});
    for(const name of names){
      for(let i=35;i+1<b.length;i++){
        const a=bands[i],p=bands[i-1],atr=mean(tr.slice(i-13,i+1));if(!(atr>0))continue;
        const slope=(a.m-bands[i-5].m)/atr;
        let dir=name.startsWith("BB")?(closes[i-1]<p.l&&closes[i]>=a.l?1:closes[i-1]>p.u&&closes[i]<=a.u?-1:0):(macd[i-1]<=sig[i-1]&&macd[i]>sig[i]?1:macd[i-1]>=sig[i-1]&&macd[i]<sig[i]?-1:0);
        if(!dir||(name==="BB_RANGE"&&Math.abs(slope)>0.5)||(name==="MACD_TREND"&&slope*dir<0.5))continue;
        const entry=b[i+1].o,risk=1.2*atr,stop=entry-dir*risk,target=entry+dir*1.5*risk;
        if(Math.min(stop,target)<=0)continue;
        const end=Math.min(i+12,b.length-1);let exit=b[end].c,exitIndex=end,reason="TIME_OR_CLOSE";
        for(let j=i+1;j<=end;j++){const hit=barExit(b[j],dir,stop,target);if(hit){exit=hit.price;reason=hit.reason;exitIndex=j;break}}
        trades.push({symbol:s.symbol,date:s.date,strategy:name,dir,signal:b[i].t,entryTime:b[i+1].t,exitTime:b[exitIndex].t,entry,exit,risk,reason,grossR:dir*(exit-entry)/risk,split:s.date<holdoutStart?"development":"holdout"});
        i=exitIndex-1;
      }
    }
  }
  const metrics=(t,c)=>{const a=t.map(x=>x.grossR-c*(x.entry+x.exit)/2/x.risk),p=a.filter(x=>x>0).reduce((s,x)=>s+x,0),l=-a.filter(x=>x<0).reduce((s,x)=>s+x,0);return {n:a.length,dates:new Set(t.map(x=>x.date)).size,expectancyR:a.length?mean(a):null,profitFactor:l?p/l:null,wins:a.filter(x=>x>0).length}};
  return {status:"RESEARCH_ONLY",holdoutStart,rejected,trades,summary:names.flatMap(strategy=>["development","holdout"].flatMap(split=>costs.map(cost=>({strategy,split,cost,...metrics(trades.filter(t=>t.strategy===strategy&&t.split===split),cost)}))))};
}
function selfTest(){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 assert(barExit({o:100,h:110,l:90},1,95,105).price===95,"stop first long");
 assert(barExit({o:100,h:110,l:90},-1,105,95).price===105,"stop first short");
 assert(barExit({o:90,h:101,l:89},1,95,105).price===90,"adverse gap");
 assert(barExit({o:110,h:111,l:100},1,95,105).price===105,"target gap conservative");
 let bars=Array.from({length:60},(_,i)=>({t:new Date(Date.UTC(2026,0,2,8,5*i)).toISOString(),o:100,h:101,l:99,c:100,v:100}));
 assert(simulate([{symbol:"TEST",date:"2026-01-02",complete:true,bars}],"2026-01-01").trades.length===0,"flat market");
 bars[40].t=bars[39].t;
 assert(simulate([{symbol:"TEST",date:"2026-01-02",complete:true,bars}],"2026-01-01").rejected.length===1,"bad timestamps");
 return "6 synthetic checks passed";
}
module.exports={simulate,barExit,selfTest};
if(require.main===module){const fs=require('node:fs'); if(process.argv[2]==='--self-test')console.log(selfTest());else console.log(JSON.stringify(simulate(JSON.parse(fs.readFileSync(process.argv[2],'utf8')),process.argv[3]),null,2));}
