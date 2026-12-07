/**
 * batch_run: offline tests with a fake chart (no TradingView needed).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { batchRun } from '../src/core/batch.js';

function fakeChart({ symbol = 'CME_MINI:MES1!', resolution = '1D', failOn = null, failRestore = false } = {}) {
  const state = { symbol, resolution };
  const calls = [];
  let restoring = false;
  const deps = {
    getChartCollection: async () => 'COL',
    getChartApi: async () => 'API',
    waitForChartReady: async () => true,
    sleep: async () => {},
    getClient: async () => { throw new Error('no client in tests'); },
    evaluate: async (expr) => {
      calls.push(expr);
      if (expr === 'API.symbol()') return state.symbol;
      if (expr === 'API.resolution()') return state.resolution;
      let m = expr.match(/^COL\.setSymbol\((".*")\)$/);
      if (m) {
        const next = JSON.parse(m[1]);
        if (next === failOn) throw new Error('boom on ' + next);
        if (failRestore && next === symbol) { restoring = true; throw new Error('cannot restore'); }
        state.symbol = next;
        return undefined;
      }
      m = expr.match(/^COL\.setResolution\((".*")\)$/);
      if (m) { if (!restoring) state.resolution = JSON.parse(m[1]); return undefined; }
      throw new Error('unexpected expression: ' + expr);
    },
    getOhlcv: async () => ({ success: true, bars: [{ close: 1 }, { close: 2 }] }),
  };
  return { state, calls, deps };
}

describe('batchRun chart restore', () => {
  it('restores the original symbol and timeframe after a successful run', async () => {
    const chart = fakeChart();
    const out = await batchRun({
      symbols: ['CME_MINI:ES1!', 'CME_MINI:NQ1!'], timeframes: ['60', '15'],
      action: 'get_ohlcv', delay_ms: 0, _deps: chart.deps,
    });
    assert.equal(out.success, true);
    assert.equal(out.successful, 4);
    assert.equal(out.restored, true);
    assert.equal(out.restore_error, undefined);
    assert.deepEqual(chart.state, { symbol: 'CME_MINI:MES1!', resolution: '1D' });
  });

  it('leaves the timeframe alone when none was requested', async () => {
    const chart = fakeChart();
    const out = await batchRun({
      symbols: ['CME_MINI:ES1!'], action: 'get_ohlcv', delay_ms: 0, _deps: chart.deps,
    });
    assert.equal(out.restored, true);
    assert.equal(chart.state.symbol, 'CME_MINI:MES1!');
    assert.equal(chart.calls.filter((c) => c.includes('setResolution')).length, 0);
  });

  it('restores even when an iteration fails and reports it', async () => {
    const chart = fakeChart({ failOn: 'BAD:SYM' });
    const out = await batchRun({
      symbols: ['CME_MINI:ES1!', 'BAD:SYM'], action: 'get_ohlcv', delay_ms: 0, _deps: chart.deps,
    });
    assert.equal(out.successful, 1);
    assert.equal(out.failed, 1);
    assert.equal(out.restored, true);
    assert.equal(chart.state.symbol, 'CME_MINI:MES1!');
  });

  it('reports a restore failure instead of throwing', async () => {
    const chart = fakeChart({ failRestore: true });
    const out = await batchRun({
      symbols: ['CME_MINI:ES1!'], timeframes: ['60'], action: 'get_ohlcv', delay_ms: 0, _deps: chart.deps,
    });
    assert.equal(out.success, true);
    assert.equal(out.restored, false);
    assert.match(out.restore_error, /cannot restore/);
  });

  it('reports restored=false when the original state cannot be read', async () => {
    const chart = fakeChart();
    chart.deps.getChartApi = async () => { throw new Error('no api'); };
    const out = await batchRun({
      symbols: ['CME_MINI:ES1!'], action: 'screenshot_unknown', delay_ms: 0, _deps: chart.deps,
    });
    assert.equal(out.restored, false);
    assert.match(out.restore_error, /could not be read/);
  });
});