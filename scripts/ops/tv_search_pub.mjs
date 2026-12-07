// Usage: node tv_search_pub.mjs <outfile.json> "<requête 1>" "<requête 2>" ...
// Recherche publique TradingView ; garde id, nom, auteur, accès (1=open source), boosts, version, image.
import { writeFileSync } from 'fs';
import { page } from './tv_lib.mjs';
const [out, ...qs] = process.argv.slice(2);
const { c, ev } = await page();
const r = await ev(`(async()=>{const qs=${JSON.stringify(qs)};const all={};for(const q of qs){try{const j=await (await fetch('https://www.tradingview.com/pubscripts-suggest-json/?search='+encodeURIComponent(q),{credentials:'include'})).json();for(const s of (j.results||[])){if(!all[s.scriptIdPart])all[s.scriptIdPart]={id:s.scriptIdPart,name:s.scriptName,author:s.author&&s.author.username,access:s.access,likes:s.agreeCount,kind:s.extra&&s.extra.kind,ver:s.version,img:s.imageUrl,query:q}}}catch(e){}}return JSON.stringify(Object.values(all).sort((a,b)=>b.likes-a.likes))})()`);
writeFileSync(out, r); const a = JSON.parse(r);
console.log(JSON.stringify({ total: a.length, open_source: a.filter(x=>x.access===1).length, out }));
await c.close();
