/**
 * Multi-symbol brief: one read-only snapshot per symbol, ranked by change.
 * The chart is moved symbol by symbol and ALWAYS put back where it was.
 */
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getState, setSymbol, setTimeframe } from './chart.js';
import { createSnapshot } from './snapshot.js';
import { saveSnapshot } from './snapshot_store.js';

export const MAX_BRIEF_SYMBOLS = 12;

function parsePercent(value) {
  const number = typeof value === 'number' ? value : Number.parseFloat(String(value).replace('%', ''));
  return Number.isFinite(number) ? number : null;
}

function fileSafe(text) {
  return String(text).replace(/[^A-Za-z0-9!_.-]/g, '_');
}

function normalizeSymbols(symbols) {
  if (!Array.isArray(symbols) || symbols.length < 1 || symbols.length > MAX_BRIEF_SYMBOLS) {
    throw new Error('symbols must list between 1 and ' + MAX_BRIEF_SYMBOLS + ' symbols');
  }
  const seen = new Set();
  const result = [];
  for (const entry of symbols) {
    if (typeof entry !== 'string' || !entry.trim()) throw new Error('Every symbol must be a nonempty string');
    const symbol = entry.trim();
    if (!seen.has(symbol)) { seen.add(symbol); result.push(symbol); }
  }
  return result;
}

function summarize(requested, report) {
  const ohlcv = report.ohlcv || {};
  const row = {
    symbol: report.chart.symbol,
    requested,
    success: true,
    partial: report.partial,
    resolution: report.chart.resolution,
    last: report.quote?.last ?? null,
    change: ohlcv.change ?? null,
    change_pct: parsePercent(ohlcv.change_pct),
    high: ohlcv.high ?? null,
    low: ohlcv.low ?? null,
    range: ohlcv.range ?? null,
    bar_count: ohlcv.bar_count ?? null,
    avg_volume: ohlcv.avg_volume ?? null,
  };
  if (report.indicators?.studies) row.indicators = report.indicators.studies.map(({ name, values }) => ({ name, values }));
  if (report.errors && Object.keys(report.errors).length) row.errors = report.errors;
  return row;
}

async function restoreChart(deps, original, timeframeChanged) {
  try {
    await deps.setSymbol({ symbol: original.symbol });
    if (timeframeChanged) await deps.setTimeframe({ timeframe: original.resolution });
    const now = await deps.getState();
    const back = now?.success === true && now.symbol === original.symbol
      && (!timeframeChanged || now.resolution === original.resolution);
    return back ? { restored: true }
      : { restored: false, restore_error: 'Chart did not return to ' + original.symbol + ' (' + original.resolution + ')' };
  } catch (error) {
    return { restored: false, restore_error: error.message };
  }
}

export async function createBrief({
  symbols, timeframe, count = 20, include_indicators = false, output_dir, settle_ms = 1000, _deps,
} = {}) {
  const list = normalizeSymbols(symbols);
  if (timeframe !== undefined && (typeof timeframe !== 'string' || !timeframe.trim())) throw new Error('timeframe must be a nonempty string');
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('count must be an integer between 1 and 500');
  if (!Number.isInteger(settle_ms) || settle_ms < 0 || settle_ms > 10000) throw new Error('settle_ms must be an integer between 0 and 10000');
  if (typeof include_indicators !== 'boolean') throw new Error('include_indicators must be a boolean');
  let directory;
  if (output_dir !== undefined) {
    if (typeof output_dir !== 'string' || !output_dir.trim()) throw new Error('output_dir must be a nonempty path');
    directory = resolve(output_dir);
    try { if (!statSync(directory).isDirectory()) throw new Error('not a directory'); }
    catch { throw new Error('output_dir must be an existing directory: ' + directory); }
  }

  const deps = {
    getState, setSymbol, setTimeframe, createSnapshot, saveSnapshot,
    now: () => new Date(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)), ..._deps,
  };
  const started = deps.now();
  const original = await deps.getState();
  if (original?.success !== true || typeof original.symbol !== 'string' || typeof original.resolution !== 'string') {
    throw new Error('Could not read the active chart before the brief');
  }
  const stamp = started.toISOString().replace(/[:.]/g, '-');
  const wanted = timeframe === undefined ? undefined : timeframe.trim();
  const results = [];
  let timeframeChanged = false;
  let restoreOutcome;
  try {
    for (const requested of list) {
      try {
        await deps.setSymbol({ symbol: requested });
        if (wanted !== undefined) { timeframeChanged = true; await deps.setTimeframe({ timeframe: wanted }); }
        if (settle_ms > 0) await deps.sleep(settle_ms);
        const report = await deps.createSnapshot({ count, include_ohlcv: true, include_indicators });
        const row = summarize(requested, report);
        if (directory) {
          const output = join(directory, stamp + '_' + fileSafe(row.symbol) + '_' + fileSafe(row.resolution) + '.json');
          row.saved_to = deps.saveSnapshot({ report, output }).path;
        }
        results.push(row);
      } catch (error) {
        results.push({ symbol: requested, requested, success: false, error: error.message });
      }
    }
  } finally {
    restoreOutcome = await restoreChart(deps, original, timeframeChanged);
  }

  const good = results.filter((row) => row.success);
  if (good.length === 0) {
    throw new Error('No symbol could be read: ' + results.map((row) => row.requested + ': ' + row.error).join('; ')
      + (restoreOutcome.restored ? '' : ' (chart not restored: ' + restoreOutcome.restore_error + ')'));
  }
  const ranking = good.filter((row) => row.change_pct !== null)
    .sort((a, b) => b.change_pct - a.change_pct)
    .map(({ symbol, change_pct, last }) => ({ symbol, change_pct, last }));
  return {
    success: true,
    schema_version: 1,
    started_at: started.toISOString(),
    finished_at: deps.now().toISOString(),
    requested_timeframe: wanted ?? null,
    bars: count,
    failed: results.length - good.length,
    ...restoreOutcome,
    ranking,
    results,
    ...(directory ? { output_dir: directory } : {}),
  };
}