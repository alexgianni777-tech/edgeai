"use strict";
// Join the two published OMXS30 CSV logs only after the report explicitly
// verifies a common D-1. Historical candidate-log headers are inconsistent;
// current rows use the documented 18-field plan layout, checked against
// the report's actual plan lines. Never infer a trade from QUALIFIED_WATCH.
const {tickersForSession}=require("./omxs30-universe");
const validDate=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+"T12:00Z"))&&new Date(d+"T12:00Z").toISOString().slice(0,10)===d;
const num=x=>typeof x==="string"&&/^\d+(?:\.\d+)?$/.test(x)?Number(x):NaN;
const pos=x=>Number.isFinite(x)&&x>0;
function parseCsvRow(s){
 const out=[];let field="",quoted=false;
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(quoted){if(ch==='"'&&s[i+1]==='"'){field+='"';i++;}else if(ch==='"')quoted=false;else field+=ch;}
  else if(ch===','){out.push(field);field="";}
  else if(ch==='"'&&field==="")quoted=true;
  else if(ch==='"')throw Error("Invalid CSV quote");
  else field+=ch;
 }
 if(quoted)throw Error("Unclosed CSV quote");
 out.push(field);return out;
}
function plansFromOmxs({report,orakletCsv,candidatesCsv,decisionDate,expectedDataDate}={}){
 const fail=reason=>({source:"OMXS30",dataAsOf:null,publicationCurrent:false,plans:[],reason,tradeAuthorization:false});
 if(!validDate(decisionDate)||!validDate(expectedDataDate)||expectedDataDate>=decisionDate||[report,orakletCsv,candidatesCsv].some(x=>typeof x!=="string"))return fail("MISSING_VERIFIED_INPUT");
 const header=report.match(/^OMXS30 SCREENER · (\d{4}-\d{2}-\d{2})\s*$/m);
 const dates=[...report.matchAll(/Rapportdag:\s*(\d{4}-\d{2}-\d{2})[^\n]*gemensam stängningsdata från\s*(\d{4}-\d{2}-\d{2})/g)];
 if(header?.[1]!==decisionDate||dates.length!==1||dates[0][1]!==decisionDate||dates[0][2]!==expectedDataDate)return fail("REPORT_DATE_MISMATCH");
 const section=report.match(/^=== 0B · ORAKLET TOPP 3[^\n]*\n([\s\S]*?)(?=^=== |$(?![\s\S]))/m)?.[1];
 if(!section||!section.includes("D-1: "+expectedDataDate+"."))return fail("ORAKLET_DATE_UNVERIFIED");
 const qualified=[...section.matchAll(/^\s*([^|\n]+?)\s*\| teknisk score (\d+)\/100\s*\|/gm)].map(m=>({name:m[1].trim(),score:Number(m[2])}));
 if(qualified.length>3||new Set(qualified.map(q=>q.name)).size!==qualified.length)return fail("AMBIGUOUS_ORAKLET_REPORT");
 const allowed=new Set(tickersForSession(decisionDate)),plans=[];
 let picks,rows;
 try{
  const orakletLines=orakletCsv.trim().split(/\r?\n/),candidateLines=candidatesCsv.trim().split(/\r?\n/);
  if(!orakletLines[0].startsWith("date,data_date,ticker,direction,grade,score,close,")||!candidateLines[0].startsWith("date,list,name,ticker,close,"))return fail("CSV_SCHEMA_MISMATCH");
  picks=orakletLines.slice(1).filter(l=>l.startsWith(decisionDate+",")).map(parseCsvRow);
  rows=candidateLines.slice(1).filter(l=>l.startsWith(decisionDate+",")).map(parseCsvRow);
 }catch{return fail("INVALID_CSV");}
 if(picks.length!==qualified.length||picks.some(p=>p.length!==13||p[1]!==expectedDataDate||!allowed.has(p[2])||p[3]!=="LONG"||p[4]!=="QUALIFIED_WATCH"||!pos(num(p[6]))))return fail("ORAKLET_LOG_MISMATCH");
 if(new Set(picks.map(p=>p[2])).size!==picks.length)return fail("DUPLICATE_ORAKLET_TICKER");
 // Match each plan to an explicit named line and its following plan in the report.
 // Keep alternate strategies separate, including different targets on one stock.
 const buckets={1:"momentum",2:"squeeze",3:"studs",4:"weakest"};
 let bucket=null,pending=null;
 const reported=[];
 for(const raw of report.replace(/\\n===/g,"\n===").split(/\r?\n/)){
  const h=raw.match(/^=== (\d+) · /);
  if(raw.startsWith("===")){bucket=h?buckets[h[1]]??null:null;pending=null;continue;}
  if(!bucket)continue;
  const row=raw.match(/^\d+\.\s+(.+?)\s+(\d+\.\d+)\s*\|/);
  if(row){pending={name:row[1].trim(),close:num(row[2]),bucket};continue;}
  const plan=raw.match(/^\s*plan\((LONG|SHORT)\): entry ~(\d+\.\d+) · stop (\d+\.\d+) \([^)]*\) · mål (\d+\.\d+) \(R\/R (\d+\.\d+)\).* · max (\d+) dagar/);
  if(plan&&pending){reported.push({...pending,direction:plan[1],entry:num(plan[2]),stop:num(plan[3]),target:num(plan[4]),reportedRR:num(plan[5]),maxHoldDays:num(plan[6])});pending=null;}
 }
 if(reported.length!==rows.length)return fail("PLAN_COUNT_MISMATCH");
 for(const p of reported){
  const found=rows.filter(r=>r.length===18&&r[1]===p.bucket&&r[2]===p.name&&allowed.has(r[3])&&num(r[4])===p.close&&num(r[12])===p.entry&&num(r[13])===p.stop&&num(r[14])===p.target&&num(r[15])===p.reportedRR&&num(r[16])===p.maxHoldDays&&r[17]===p.direction);
  if(found.length!==1||![p.entry,p.stop,p.target,p.maxHoldDays].every(pos)||!(p.direction==="LONG"?p.stop<p.entry&&p.entry<p.target:p.target<p.entry&&p.entry<p.stop))return fail("PLAN_REPORT_LOG_MISMATCH");
  const ticker=found[0][3],pick=picks.find(x=>x[2]===ticker),q=qualified.find(x=>x.name===p.name);
  if(pick&&(!q||num(pick[5])!==q.score||Math.abs(num(pick[6])-p.close)>0.011))return fail("ORAKLET_SCORE_OR_CLOSE_MISMATCH");
  plans.push({ticker,source:"OMXS30",strategy:p.bucket,name:p.name,direction:p.direction,entry:p.entry,stop:p.stop,target:p.target,reportedRR:p.reportedRR,maxHoldDays:p.maxHoldDays,orakletQualified:!!pick&&p.direction==="LONG",orakletScore:pick&&p.direction==="LONG"?q.score:null,tradeAuthorization:false});
 }
 if(picks.some(p=>!plans.some(x=>x.ticker===p[2]&&x.orakletQualified)))return fail("QUALIFIED_WITHOUT_MATCHING_PLAN");
 if(new Set(plans.map(x=>x.ticker+"|"+x.strategy+"|"+x.direction)).size!==plans.length)return fail("DUPLICATE_PLAN");
 return {source:"OMXS30",dataAsOf:expectedDataDate,publicationCurrent:true,plans,tradeAuthorization:false};
}
module.exports={plansFromOmxs,parseCsvRow};
