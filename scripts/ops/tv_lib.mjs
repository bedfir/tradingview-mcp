// Usage: node tv_lib.mjs  (module partagé)
import CDP from 'chrome-remote-interface';
export async function page() {
  const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const t = targets.find(t => t.type === 'page' && t.url?.includes('tradingview.com/chart'));
  if (!t) throw new Error('TradingView Desktop non lancé avec CDP (port 9222)');
  const c = await CDP({ host: '127.0.0.1', port: 9222, target: t.id });
  await c.Runtime.enable();
  const ev = async (expr) => { const r = await c.Runtime.evaluate({ expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,300)); return r.result.value; };
  return { c, ev };
}
