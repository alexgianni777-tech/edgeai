"use strict";
// GitHub Pages must expose only user-facing artifacts, not source, workflows,
// node_modules, local journals, or future secret-bearing files.
const fs=require("node:fs"),path=require("node:path");
const root=__dirname,dist=path.join(root,"dist");
const files=["index.html","edgeai.html","tracker.html","cross-asset.html","manifest.json","icon.svg","apple-touch-icon.png"];
if(fs.existsSync(dist))fs.rmSync(dist,{recursive:true,force:true});
fs.mkdirSync(dist,{recursive:true});
for(const name of files){
 const source=path.join(root,name);
 if(!fs.existsSync(source))throw Error("Missing public asset "+name);
 fs.copyFileSync(source,path.join(dist,name));
}
const dataPath=path.join(root,"public","data.json");
const data=JSON.parse(fs.readFileSync(dataPath,"utf8"));
if(data.demo||!data.markets?.SE?.dataAsOf||data.strategyScope!=="OMXS30_ONLY"||
   data.markets.US?.setups?.length)
 throw Error("Refusing to deploy missing/demo market dataset");
fs.copyFileSync(dataPath,path.join(dist,"data.json"));
console.log("Pages staging ready: "+files.length+" assets + data.json; no repository source uploaded");

const {emptyBoard,validateBoard}=require("./cross-asset-board");
const boardPath=path.join(root,"public","cross-asset.json");
let board=emptyBoard(new Date());
try {
 const candidate=JSON.parse(fs.readFileSync(boardPath,"utf8"));
 if(validateBoard(candidate)) board=candidate;
 else console.warn("Cross-asset snapshot rejected; publishing unavailable state");
} catch { console.warn("Missing cross-asset snapshot; publishing unavailable state"); }
fs.writeFileSync(path.join(dist,"cross-asset.json"),JSON.stringify(board));
