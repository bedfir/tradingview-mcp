// Usage: node tv_dump_bars.mjs <SYMBOL ex CME_MINI:MES1!> <RES ex 1|5|15|60|240|D> <outfile.csv>
// Charge tout l'historique disponible du plan puis écrit le CSV (time,open,high,low,close,volume).
import { writeFileSync } from 'fs';
import { page } from './tv_lib.mjs';
const [sym, res, out] = process.argv.slice(2);
const { c, ev } = await page();
const r = await ev(`(async()=>{const w=window.TradingViewApi._activeChartWidgetWV.value();
 await new Promise(ok=>{w.setSymbol(${JSON.stringify(sym)},()=>ok());setTimeout(ok,8000)});
 await new Promise(ok=>{w.setResolution(${JSON.stringify(res)},()=>ok());setTimeout(ok,8000)});
 await new Promise(r=>setTimeout(r,2500));
 const s=w._chartWidget.model().mainSeries();let last=-1,stall=0;
 for(let i=0;i<80;i++){const n=s.bars().size();if(n===last){if(++stall>=3)break}else stall=0;last=n;if(!s.requestMoreDataAvailable())break;s.requestMoreData(5000);await new Promise(r=>setTimeout(r,2000))}
 const b=s.bars();const rows=[];for(let i=b.firstIndex();i<=b.lastIndex();i++){const v=b.valueAt(i);if(v)rows.push(v.slice(0,6).join(','))}
 return JSON.stringify({sym:w.symbol(),res:w.resolution(),rows})})()`);
const d = JSON.parse(r);
writeFileSync(out, 'time,open,high,low,close,volume\n' + d.rows.join('\n'));
const ts = i => new Date(Number(d.rows[i].split(',')[0])*1000).toISOString();
console.log(JSON.stringify({ sym: d.sym, res: d.res, bars: d.rows.length, from: ts(0), to: ts(d.rows.length-1), out }));
await c.close();
