// Usage: node tv_pull_pub.mjs <outdir> <id1>:<ver1> <id2>:<ver2> ...   (id = PUB;xxxx, open source uniquement)
// Écrit <outdir>/<slug>.pine avec une 1re ligne // SOURCE.
import { writeFileSync, mkdirSync } from 'fs';
import { page } from './tv_lib.mjs';
const [outdir, ...items] = process.argv.slice(2); mkdirSync(outdir, { recursive: true });
const { c, ev } = await page();
for (const it of items) {
  const k = it.lastIndexOf(':'); const id = it.slice(0, k), ver = it.slice(k + 1);
  const r = JSON.parse(await ev(`(async()=>{const r=await (await fetch('https://pine-facade.tradingview.com/pine-facade/get/'+encodeURIComponent(${JSON.stringify(id)})+'/'+${JSON.stringify(ver)},{credentials:'include'})).json();return JSON.stringify({src:r.source||'',name:r.scriptName||r.scriptTitle||''})})()`));
  if (!r.src) { console.log(JSON.stringify({ id, error: 'pas de source (protégé ?)' })); continue; }
  const slug = (r.name || id).replace(/[^\w]+/g, '_').replace(/^_|_$/g, '').slice(0, 80);
  writeFileSync(`${outdir}/${slug}.pine`, `// SOURCE: ${id} v${ver}\n` + r.src);
  console.log(JSON.stringify({ id, file: `${slug}.pine`, lines: r.src.split('\n').length, license: /Mozilla/.test(r.src) ? 'MPL-2.0' : /NonCommercial/.test(r.src) ? 'CC-BY-NC-SA' : 'unknown' }));
}
await c.close();
