/**
 * Multi-symbol brief: offline tests with injected chart dependencies.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBrief } from '../src/core/brief.js';
import { createBriefCommand } from '../src/cli/commands/brief.js';
import { registerBriefTools } from '../src/tools/brief.js';
import { saveSnapshot } from '../src/core/snapshot_store.js';

const MARKET = {
  'CME_MINI:ES1!': { last: 7000, change: 35, change_pct: '0.50%' },
  'CME_MINI:NQ1!': { last: 25000, change: -250, change_pct: '-1.00%' },
  'CME_MINI:MES1!': { last: 7001, change: 70, change_pct: '1.00%' },
};
const ALIAS = { 'ES1!': 'CME_MINI:ES1!', 'NQ1!': 'CME_MINI:NQ1!', 'MES1!': 'CME_MINI:MES1!', 'MESZ': 'CME_MINI:MES1!' };

function fakeChart({ start = { symbol: 'CME_MINI:MES1!', resolution: '5' }, failOn = new Set(), restoreFails = false } = {}) {
  const chart = { ...start, calls: [], snapshots: [] };
  chart.deps = {
    getState: async () => ({ success: true, symbol: chart.symbol, resolution: chart.resolution }),
    setSymbol: async ({ symbol }) => {
      chart.calls.push(['symbol', symbol]);
      if (restoreFails && symbol === start.symbol) throw new Error('restore blocked');
      if (!ALIAS[symbol] && !MARKET[symbol]) throw new Error('Unknown symbol ' + symbol);
      chart.symbol = ALIAS[symbol] || symbol;
    },
    setTimeframe: async ({ timeframe }) => { chart.calls.push(['timeframe', timeframe]); chart.resolution = timeframe; },
    createSnapshot: async (options) => {
      chart.snapshots.push(options);
      if (failOn.has(chart.symbol)) throw new Error('Quote unavailable for ' + chart.symbol);
      const m = MARKET[chart.symbol];
      return {
        success: true, schema_version: 1, partial: false, captured_at: '2026-12-07T12:00:00.000Z',
        chart: { success: true, symbol: chart.symbol, resolution: chart.resolution, studies: [] },
        quote: { success: true, symbol: chart.symbol, last: m.last },
        ohlcv: { success: true, bar_count: options.count, change: m.change, change_pct: m.change_pct, high: m.last + 10, low: m.last - 10, range: 20, avg_volume: 1000 },
        indicators: options.include_indicators ? { success: true, studies: [{ name: 'EMA', values: { EMA: '1' } }] } : null,
        errors: {},
      };
    },
    now: () => new Date('2026-12-07T12:00:00.000Z'),
    sleep: async () => {},
  };
  return chart;
}

describe('createBrief', () => {
  const folders = [];
  afterEach(() => { while (folders.length) rmSync(folders.pop(), { recursive: true, force: true }); });

  it('ranks symbols by change and restores the original chart', async () => {
    const chart = fakeChart();
    const brief = await createBrief({ symbols: ['ES1!', 'NQ1!', 'MES1!'], _deps: chart.deps });
    assert.equal(brief.success, true);
    assert.deepEqual(brief.ranking.map((row) => row.symbol), ['CME_MINI:MES1!', 'CME_MINI:ES1!', 'CME_MINI:NQ1!']);
    assert.deepEqual(brief.ranking.map((row) => row.change_pct), [1, 0.5, -1]);
    assert.equal(brief.restored, true);
    assert.equal(chart.symbol, 'CME_MINI:MES1!');
    assert.equal(chart.resolution, '5');
    assert.equal(brief.results.length, 3);
    assert.equal(brief.results[0].last, 7000);
    assert.equal(brief.results[0].indicators, undefined);
    assert.deepEqual(chart.snapshots[0], { count: 20, include_ohlcv: true, include_indicators: false });
  });

  it('switches timeframe when asked and restores it', async () => {
    const chart = fakeChart();
    const brief = await createBrief({ symbols: ['ES1!'], timeframe: 'D', count: 2, include_indicators: true, _deps: chart.deps });
    assert.equal(brief.requested_timeframe, 'D');
    assert.equal(brief.results[0].resolution, 'D');
    assert.deepEqual(brief.results[0].indicators, [{ name: 'EMA', values: { EMA: '1' } }]);
    assert.equal(brief.bars, 2);
    assert.equal(chart.resolution, '5', 'original timeframe restored');
    assert.deepEqual(chart.calls.filter(([kind]) => kind === 'timeframe').map(([, value]) => value), ['D', '5']);
  });

  it('reports a failing symbol without losing the others and still restores', async () => {
    const chart = fakeChart({ failOn: new Set(['CME_MINI:NQ1!']) });
    const brief = await createBrief({ symbols: ['ES1!', 'NQ1!', 'BOGUS'], _deps: chart.deps });
    assert.equal(brief.failed, 2);
    assert.equal(brief.restored, true);
    assert.deepEqual(brief.results.map((row) => row.success), [true, false, false]);
    assert.match(brief.results[1].error, /Quote unavailable/);
    assert.match(brief.results[2].error, /Unknown symbol BOGUS/);
    assert.equal(chart.symbol, 'CME_MINI:MES1!');
  });

  it('throws when nothing can be read, after restoring the chart', async () => {
    const chart = fakeChart();
    await assert.rejects(createBrief({ symbols: ['BOGUS'], _deps: chart.deps }), /No symbol could be read: BOGUS: Unknown symbol BOGUS/);
    assert.equal(chart.symbol, 'CME_MINI:MES1!');
  });

  it('says so when the original chart cannot be restored', async () => {
    const chart = fakeChart({ restoreFails: true });
    const brief = await createBrief({ symbols: ['ES1!'], _deps: chart.deps });
    assert.equal(brief.restored, false);
    assert.match(brief.restore_error, /restore blocked/);
  });

  it('deduplicates symbols and validates every option before touching the chart', async () => {
    const chart = fakeChart();
    const brief = await createBrief({ symbols: [' ES1! ', 'ES1!'], _deps: chart.deps });
    assert.equal(brief.results.length, 1);
    const bad = [
      [{ symbols: [] }, /between 1 and 12/],
      [{ symbols: Array.from({ length: 13 }, (_, i) => 'S' + i) }, /between 1 and 12/],
      [{ symbols: ['ES1!', ''] }, /nonempty string/],
      [{ symbols: ['ES1!'], count: 0 }, /count must be/],
      [{ symbols: ['ES1!'], count: 501 }, /count must be/],
      [{ symbols: ['ES1!'], settle_ms: -1 }, /settle_ms/],
      [{ symbols: ['ES1!'], timeframe: '' }, /timeframe/],
      [{ symbols: ['ES1!'], include_indicators: 'yes' }, /boolean/],
      [{ symbols: ['ES1!'], output_dir: join(tmpdir(), 'tv-brief-missing-' + Date.now()) }, /existing directory/],
    ];
    const untouched = fakeChart();
    for (const [input, pattern] of bad) await assert.rejects(createBrief({ ...input, _deps: untouched.deps }), pattern);
    assert.deepEqual(untouched.calls, [], 'invalid input never moves the chart');
  });

  it('saves one new snapshot file per symbol and never overwrites', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'tv-brief-'));
    folders.push(directory);
    const chart = fakeChart();
    const brief = await createBrief({ symbols: ['ES1!', 'NQ1!'], output_dir: directory, _deps: { ...chart.deps, saveSnapshot } });
    const files = readdirSync(directory).sort();
    assert.deepEqual(files, ['2026-12-07T12-00-00-000Z_CME_MINI_ES1!_5.json', '2026-12-07T12-00-00-000Z_CME_MINI_NQ1!_5.json']);
    assert.equal(brief.results[0].saved_to, join(directory, files[0]));
    assert.equal(JSON.parse(readFileSync(join(directory, files[0]), 'utf8')).chart.symbol, 'CME_MINI:ES1!');
    const again = await createBrief({ symbols: ['ES1!'], output_dir: directory, _deps: { ...chart.deps, saveSnapshot } }).catch((error) => error);
    assert.match(String(again.message), /No symbol could be read.*already exists/);
    assert.equal(readdirSync(directory).length, 2);
  });
});

describe('brief MCP tool and CLI command', () => {
  it('registers chart_brief, returns JSON and reports errors with isError', async () => {
    const tools = new Map();
    let received;
    registerBriefTools({ tool: (name, description, schema, handler) => tools.set(name, { description, schema, handler }) }, {
      brief: async (options) => { received = options; if (options.symbols[0] === 'BAD') throw new Error('boom'); return { success: true, ranking: [] }; },
    });
    const { handler, schema, description } = tools.get('chart_brief');
    assert.match(description, /always restores/);
    assert.ok(!('output_dir' in schema), 'the MCP tool never writes files');
    const ok = await handler({ symbols: ['ES1!'], count: 5 });
    assert.deepEqual(received, { symbols: ['ES1!'], count: 5 });
    assert.equal(JSON.parse(ok.content[0].text).success, true);
    const failed = await handler({ symbols: ['BAD'] });
    assert.equal(failed.isError, true);
    assert.equal(JSON.parse(failed.content[0].text).error, 'boom');
  });

  it('CLI parses arguments and forwards them', async () => {
    let received;
    const command = createBriefCommand({ brief: async (options) => { received = options; return { success: true }; } });
    await command.handler({ timeframe: 'D', count: '30', indicators: true, settle: '0', 'output-dir': 'out' }, ['ES1!', 'NQ1!']);
    assert.deepEqual(received, { symbols: ['ES1!', 'NQ1!'], timeframe: 'D', count: 30, settle_ms: 0, include_indicators: true, output_dir: 'out' });
  });

  it('CLI rejects bad input with exit code 1 before calling the brief', () => {
    const command = createBriefCommand({ brief: () => { throw new Error('must not run'); } });
    const cases = [
      [{}, [], /Usage: tv brief/],
      [{}, Array.from({ length: 13 }, (_, i) => 'S' + i), /Usage: tv brief/],
      [{ count: '0' }, ['ES1!'], /--count requires/],
      [{ count: 'abc' }, ['ES1!'], /--count requires/],
      [{ settle: '10001' }, ['ES1!'], /--settle requires/],
      [{ bogus: true }, ['ES1!'], /Unknown brief option/],
      [{ timeframe: '--count' }, ['ES1!'], /--timeframe requires a value/],
    ];
    for (const [options, positionals, pattern] of cases) {
      assert.throws(() => command.handler(options, positionals), (error) => pattern.test(error.message) && error.exitCode === 1);
    }
  });
});