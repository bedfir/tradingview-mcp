/**
 * Core batch execution logic.
 */
import { evaluate, getClient, getChartApi, getChartCollection, safeString } from '../connection.js';
import { waitForChartReady } from '../wait.js';
import { getOhlcv } from './data.js';
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCREENSHOT_DIR = join(dirname(dirname(__dirname)), 'screenshots');

async function readChart(d, apiPath) {
  if (!apiPath) return null;
  try {
    const symbol = await d.evaluate(`${apiPath}.symbol()`);
    const resolution = await d.evaluate(`${apiPath}.resolution()`);
    return symbol ? { symbol, resolution } : null;
  } catch {
    return null;
  }
}

async function restoreBatchChart(d, { colPath, apiPath }, original, timeframeUsed) {
  if (!original) return { restored: false, restore_error: 'Original chart state could not be read' };
  try {
    const target = colPath || apiPath;
    await d.evaluate(`${target}.setSymbol(${safeString(original.symbol)})`);
    if (timeframeUsed && original.resolution) {
      await d.evaluate(`${target}.setResolution(${safeString(original.resolution)})`);
    }
    await d.waitForChartReady(original.symbol);
    const now = await readChart(d, apiPath);
    const back = now && now.symbol === original.symbol
      && (!timeframeUsed || now.resolution === original.resolution);
    return back ? { restored: true }
      : { restored: false, restore_error: 'Chart did not return to ' + original.symbol + ' (' + original.resolution + ')' };
  } catch (error) {
    return { restored: false, restore_error: error.message };
  }
}

export async function batchRun({ symbols, timeframes, action, delay_ms, ohlcv_count, _deps }) {
  const d = {
    evaluate, getClient, getChartApi, getChartCollection, waitForChartReady, getOhlcv,
    sleep: (ms) => new Promise(r => setTimeout(r, ms)),
    ..._deps,
  };
  const tfs = timeframes && timeframes.length > 0 ? timeframes : [null];
  const delay = delay_ms || 2000;
  const results = [];

  let colPath, apiPath;
  try { colPath = await d.getChartCollection(); } catch {}
  try { apiPath = await d.getChartApi(); } catch {}

  const original = await readChart(d, apiPath);
  let restoreOutcome;

  try {
    for (const symbol of symbols) {
      for (const tf of tfs) {
        const combo = { symbol, timeframe: tf };
        try {
          if (colPath) await d.evaluate(`${colPath}.setSymbol(${safeString(symbol)})`);
          else if (apiPath) await d.evaluate(`${apiPath}.setSymbol(${safeString(symbol)})`);

          if (tf) {
            if (colPath) await d.evaluate(`${colPath}.setResolution(${safeString(tf)})`);
            else if (apiPath) await d.evaluate(`${apiPath}.setResolution(${safeString(tf)})`);
          }

          await d.waitForChartReady(symbol);
          await d.sleep(delay);

          let actionResult;
          if (action === 'screenshot') {
            mkdirSync(SCREENSHOT_DIR, { recursive: true });
            const client = await d.getClient();
            const { data } = await client.Page.captureScreenshot({ format: 'png' });
            const ts = new Date().toISOString().replace(/[:.]/g, '-');
            const fname = `batch_${symbol}_${tf || 'default'}_${ts}`.replace(/[\/\\]/g, '_') + '.png';
            const filePath = join(SCREENSHOT_DIR, fname);
            writeFileSync(filePath, Buffer.from(data, 'base64'));
            actionResult = { file_path: filePath };
          } else if (action === 'get_ohlcv') {
            const ohlcv = await d.getOhlcv({ count: Math.min(ohlcv_count || 100, 500) });
            const bars = ohlcv.bars || [];
            actionResult = { bar_count: bars.length, last_bar: bars[bars.length - 1] || null };
          } else if (action === 'get_strategy_results') {
            await d.sleep(1000);
            actionResult = await d.evaluate(`
              (function() {
                var metrics = {};
                var panel = document.querySelector('[data-name="backtesting"]') || document.querySelector('[class*="strategyReport"]');
                if (!panel) return { error: 'Strategy Tester not found' };
                var items = panel.querySelectorAll('[class*="reportItem"], [class*="metric"]');
                items.forEach(function(item) {
                  var label = item.querySelector('[class*="label"]');
                  var value = item.querySelector('[class*="value"]');
                  if (label && value) metrics[label.textContent.trim()] = value.textContent.trim();
                });
                return { metric_count: Object.keys(metrics).length, metrics: metrics };
              })()
            `);
          } else {
            actionResult = { error: 'Unknown action or API not available: ' + action };
          }
          results.push({ ...combo, success: true, result: actionResult });
        } catch (err) {
          results.push({ ...combo, success: false, error: err.message });
        }
      }
    }
  } finally {
    restoreOutcome = await restoreBatchChart(d, { colPath, apiPath }, original, tfs.some(Boolean));
  }

  const successCount = results.filter(r => r.success).length;
  return {
    success: true,
    total_iterations: results.length,
    successful: successCount,
    failed: results.length - successCount,
    ...restoreOutcome,
    results,
  };
}