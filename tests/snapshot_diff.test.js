import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { compareSnapshots } from '../src/core/snapshot_diff.js';
import { registerSnapshotDiffTools } from '../src/tools/snapshot_diff.js';
import { snapshot } from '../src/core/index.js';

function report(overrides = {}) {
  return {
    schema_version: 1, success: true, partial: false,
    captured_at: '2026-12-07T12:00:00.000Z',
    chart: { symbol: 'NASDAQ:AAPL', resolution: '60', chartType: 1, studies: [{ id: 'ema-1', name: 'EMA' }] },
    quote: { success: true, symbol: 'NASDAQ:AAPL', last: 100 },
    ohlcv: { success: true, bar_count: 100, period: { from: 1000, to: 2000 }, open: 90, close: 100, high: 102, low: 88, range: 14, avg_volume: 1000 },
    indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', values: { EMA: '99.5' } }] },
    ...overrides,
  };
}

describe('saved snapshot comparison (offline)', () => {
  it('exports comparison through the public snapshot namespace', () => {
    assert.equal(snapshot.compareSnapshots, compareSnapshots);
  });

  it('reports quote, OHLCV-summary and indicator changes without mutating input', () => {
    const before = report();
    const after = report({
      captured_at: '2026-12-07T12:01:00.000Z',
      quote: { success: true, symbol: 'NASDAQ:AAPL', last: 105 },
      ohlcv: { ...before.ohlcv, close: 105 },
      indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', values: { EMA: '100.5' } }] },
    });
    const original = JSON.stringify({ before, after });
    const diff = compareSnapshots({ before, after });
    assert.equal(diff.partial, false);
    assert.equal(diff.elapsed_ms, 60000);
    assert.deepEqual(diff.quote, { before: 100, after: 105, change: 5, change_pct: 5 });
    assert.equal(diff.ohlcv.find(({ metric }) => metric === 'close').change, 5);
    assert.deepEqual(diff.indicators.changed[0].values, [{ field: 'EMA', before: '99.5', after: '100.5', change: 1 }]);
    assert.equal(JSON.stringify({ before, after }), original);
  });

  it('identifies indicator additions and removals by ID, preserving duplicate names', () => {
    const before = report({ chart: { ...report().chart, studies: [{ id: 'one', name: 'EMA' }, { id: 'two', name: 'EMA' }] }, indicators: { success: true, studies: [{ id: 'one', name: 'EMA', values: {} }, { id: 'two', name: 'EMA', values: {} }] } });
    const after = report({ chart: { ...report().chart, studies: [{ id: 'two', name: 'EMA' }, { id: 'three', name: 'EMA' }] }, indicators: { success: true, studies: [{ id: 'two', name: 'EMA', values: {} }, { id: 'three', name: 'EMA', values: {} }] } });
    const diff = compareSnapshots({ before, after });
    assert.deepEqual(diff.indicators.added, [{ id: 'three', name: 'EMA' }]);
    assert.deepEqual(diff.indicators.removed, [{ id: 'one', name: 'EMA' }]);
    assert.deepEqual(diff.indicators.changed, []);
  });

  it('preserves formatted or textual values without inventing numeric changes', () => {
    const before = report({ indicators: { success: true, studies: [{ id: 'one', name: 'Study', values: { state: 'Buy', percent: '5%', grouped: '1,000', removed: '2' } }] } });
    const after = report({ indicators: { success: true, studies: [{ id: 'one', name: 'Study', values: { state: 'Sell', percent: '6%', grouped: '2,000', added: '3' } }] } });
    const values = compareSnapshots({ before, after }).indicators.changed[0].values;
    assert.ok(values.every(({ change }) => change === null));
    assert.equal(values.find(({ field }) => field === 'removed').after, null);
    assert.equal(values.find(({ field }) => field === 'added').before, null);
  });

  it('handles a zero baseline without Infinity and accepts valid zero prices', () => {
    const diff = compareSnapshots({ before: report({ quote: { success: true, symbol: 'NASDAQ:AAPL', last: 0 } }), after: report() });
    assert.equal(diff.quote.change, 100);
    assert.equal(diff.quote.change_pct, null);
  });

  it('marks omitted or failed sections as unavailable', () => {
    const before = report({ partial: true, quote: null, indicators: undefined });
    const diff = compareSnapshots({ before, after: report() });
    assert.equal(diff.partial, true);
    assert.deepEqual(diff.unavailable, ['quote', 'indicators']);
    assert.equal(diff.quote, null);
    assert.equal(diff.indicators, null);
  });

  it('rejects comparisons with no shared data section', () => {
    const before = report({ quote: undefined, ohlcv: undefined, indicators: undefined });
    assert.throws(() => compareSnapshots({ before, after: before }), /No shared data/);
  });

  for (const [field, value] of [['symbol', 'NASDAQ:MSFT'], ['resolution', 'D'], ['chartType', 0]]) {
    it('rejects mismatched chart ' + field, () => {
      const after = report({ chart: { ...report().chart, [field]: value }, quote: undefined });
      assert.throws(() => compareSnapshots({ before: report(), after }), /different chart/);
    });
  }

  it('rejects reversed time order and invalid timestamps', () => {
    assert.throws(() => compareSnapshots({ before: report(), after: report({ captured_at: '2026-12-06T12:00:00.000Z' }) }), /older/);
    for (const captured_at of ['bad', '123', '2026-02-31T12:00:00.000Z', null]) {
      assert.throws(() => compareSnapshots({ before: report({ captured_at }), after: report() }), /timestamp/);
    }
  });

  it('rejects unsupported, unsuccessful and malformed snapshots', () => {
    for (const before of [null, {}, report({ schema_version: 2 }), report({ success: false }), report({ partial: undefined }), report({ chart: {} })]) {
      assert.throws(() => compareSnapshots({ before, after: report() }));
    }
    assert.throws(() => compareSnapshots({ before: report({ quote: { success: false } }), after: report() }), /unsuccessful/);
    assert.throws(() => compareSnapshots({ before: report({ quote: { success: true, symbol: 'OTHER', last: 100 } }), after: report() }), /quote symbol/);
    assert.throws(() => compareSnapshots({ before: report({ quote: { success: true, symbol: 'NASDAQ:AAPL', last: 'not a price' } }), after: report() }), /finite numbers/);
    assert.throws(() => compareSnapshots({ before: report({ ohlcv: { success: true } }), after: report() }), /summary metrics/);
  });

  it('limits ambiguous or missing indicator identities to a partial section', () => {
    for (const studies of [[{ id: null, values: {} }], [{ id: 'one', values: {} }, { id: 'one', values: {} }], [{ id: 'one', values: [] }]]) {
      const diff = compareSnapshots({ before: report({ indicators: { success: true, studies } }), after: report() });
      assert.equal(diff.indicators, null);
      assert.equal(diff.partial, true);
      assert.ok(diff.unavailable.includes('indicators'));
      assert.match(diff.reasons.indicators, /indicator/);
      assert.equal(diff.quote.change, 0);
    }
  });

  it('treats prototype-like value names as ordinary own fields', () => {
    const before = report({ indicators: { success: true, studies: [{ id: 'one', name: 'Study', values: {} }] } });
    const after = report({ indicators: { success: true, studies: [{ id: 'one', name: 'Study', values: JSON.parse('{"constructor":"3","__proto__":"4"}') }] } });
    const values = compareSnapshots({ before, after }).indicators.changed[0].values;
    assert.ok(values.every(({ before }) => before === null));
    assert.equal(values.find(({ field }) => field === 'constructor').after, '3');
    assert.equal(values.find(({ field }) => field === '__proto__').after, '4');
  });

  it('exposes an MCP comparison tool with success and error responses', async () => {
    let registration;
    registerSnapshotDiffTools({ tool: (...args) => { registration = args; } });
    const [name, , schema, handler] = registration;
    assert.equal(name, 'chart_snapshot_diff');
    assert.equal(schema.before.safeParse([]).success, false);
    const options = { before: report(), after: report() };
    const response = await handler(options);
    assert.equal(JSON.parse(response.content[0].text).quote.change, 0);
    assert.equal(response.isError, undefined);
    const invalid = await handler({ before: {}, after: {} });
    assert.equal(invalid.isError, true);
    assert.equal(JSON.parse(invalid.content[0].text).success, false);
  });

  it('distinguishes missing displayed values from actual indicator removal', () => {
    const before = report();
    const after = report({ indicators: { success: true, studies: [] } });
    const diff = compareSnapshots({ before, after });
    assert.deepEqual(diff.indicators.added, []);
    assert.deepEqual(diff.indicators.removed, []);
    assert.deepEqual(diff.indicators.values_unavailable, [{ id: 'ema-1', name: 'EMA', side: 'after' }]);
    assert.equal(diff.partial, true);
    const warmingUp = compareSnapshots({ before: after, after: before });
    assert.deepEqual(warmingUp.indicators.added, []);
    assert.equal(warmingUp.indicators.values_unavailable[0].side, 'before');
  });

  it('does not infer membership changes when chart study metadata is missing', () => {
    const before = report({ chart: { symbol: 'NASDAQ:AAPL', resolution: '60', chartType: 1 } });
    const after = report({ indicators: { success: true, studies: [] } });
    const diff = compareSnapshots({ before, after });
    assert.equal(diff.indicators.membership_available, false);
    assert.deepEqual(diff.indicators.removed, []);
    assert.equal(diff.partial, true);
  });

  it('does not mark drawing-only indicators without values on either side as a partial comparison', () => {
    const before = report({ indicators: { success: true, studies: [] } });
    const diff = compareSnapshots({ before, after: before });
    assert.equal(diff.indicators.values_unavailable[0].side, 'both');
    assert.equal(diff.partial, false);
  });

  it('compares present values rather than trusting contradictory membership metadata', () => {
    const before = report();
    const after = report({ chart: { ...before.chart, studies: [] }, indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', values: { EMA: '100.5' } }] } });
    const diff = compareSnapshots({ before, after });
    assert.equal(diff.indicators.membership_available, false);
    assert.deepEqual(diff.indicators.removed, []);
    assert.deepEqual(diff.indicators.added, []);
    assert.equal(diff.indicators.changed[0].values[0].change, 1);
    assert.equal(diff.partial, true);
  });

  it('includes OHLCV windows and suppresses window-dependent deltas for different bar counts', () => {
    const before = report();
    const after = report({ ohlcv: { ...before.ohlcv, bar_count: 50, period: { from: 1500, to: 2000 }, high: 101, close: 101 } });
    const diff = compareSnapshots({ before, after });
    assert.equal(diff.ohlcv_window.same_bar_count, false);
    assert.equal(diff.ohlcv_window.same_period, false);
    assert.deepEqual(diff.ohlcv_window.before, { bar_count: 100, period: { from: 1000, to: 2000 } });
    assert.equal(diff.ohlcv.find(({ metric }) => metric === 'high').change, null);
    assert.equal(diff.ohlcv.find(({ metric }) => metric === 'close').change, 1);
  });

  it('marks changed indicator inputs and does not present their delta as market movement', () => {
    const before = report({ indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', inputs: { length: 20, source: 'close' }, values: { EMA: '100' } }] } });
    const after = report({ indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', inputs: { source: 'close', length: 50 }, values: { EMA: '105' } }] } });
    const diff = compareSnapshots({ before, after });
    assert.equal(diff.indicators.changed[0].inputs_changed, true);
    assert.equal(diff.indicators.changed[0].values[0].change, null);
    after.indicators.studies[0].inputs.length = 20;
    after.indicators.studies[0].values.EMA = '100';
    assert.deepEqual(compareSnapshots({ before, after }).indicators.changed, []);
  });

  it('uses the magnitude of a negative initial quote for percentage changes', () => {
    const before = report({ quote: { success: true, symbol: 'NASDAQ:AAPL', last: -10 } });
    const after = report({ quote: { success: true, symbol: 'NASDAQ:AAPL', last: -5 } });
    assert.deepEqual(compareSnapshots({ before, after }).quote, { before: -10, after: -5, change: 5, change_pct: 50 });
  });

  it('does not label unavailable input metadata as a configuration edit', () => {
    const before = report();
    before.indicators.studies[0].inputs = { length: 20 };
    const after = report();
    after.indicators.studies[0].inputs = null;
    after.indicators.studies[0].values.EMA = '100.5';
    const entry = compareSnapshots({ before, after }).indicators.changed[0];
    assert.equal(entry.inputs_available, false);
    assert.equal(entry.inputs_changed, false);
    assert.equal(entry.values[0].change, 1);
  });

  it('parses a leading Unicode minus while preserving the original displayed text', () => {
    const before = report({ indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', values: { EMA: '−1.25' } }] } });
    const after = report({ indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', values: { EMA: '−0.25' } }] } });
    const value = compareSnapshots({ before, after }).indicators.changed[0].values[0];
    assert.equal(value.before, '−1.25');
    assert.equal(value.change, 1);
  });

  it('compares real JSON files through the CLI, including Windows encodings and spaces', () => {
    const folder = mkdtempSync(join(tmpdir(), 'tv-snapshot-diff-'));
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const run = (...args) => execFileSync(process.execPath, [cli, 'snapshot-diff', ...args], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const first = join(folder, 'before capture\'s.json');
      const last = join(folder, 'after capture.json');
      writeFileSync(first, '\uFEFF' + JSON.stringify(report()));
      writeFileSync(last, '\uFEFF' + JSON.stringify(report({ quote: { success: true, symbol: 'NASDAQ:AAPL', last: 101 } })), 'utf16le');
      assert.equal(JSON.parse(run(first, last)).quote.change, 1);
      assert.throws(() => run(first), (error) => error.status === 1 && /Usage:/.test(error.stderr.toString()));
      writeFileSync(last, '{');
      assert.throws(() => run(first, last), (error) => error.status === 1 && /Could not read snapshot JSON/.test(error.stderr.toString()));
      const cdpFile = join(folder, 'cdp-connection.json');
      writeFileSync(cdpFile, '{');
      assert.throws(() => run(first, cdpFile), (error) => error.status === 1 && /Could not read snapshot JSON/.test(error.stderr.toString()));
      assert.throws(() => run(first, join(folder, 'missing.json')), (error) => error.status === 1);
      assert.throws(() => run(first, folder), (error) => error.status === 1 && /regular file/.test(error.stderr.toString()));
      writeFileSync(last, Buffer.alloc(10 * 1024 * 1024 + 1));
      assert.throws(() => run(first, last), (error) => error.status === 1 && /10 MiB/.test(error.stderr.toString()));
      assert.match(run('--help'), /Compare two saved snapshot/);
    } finally {
      assert.equal(dirname(resolve(folder)), resolve(tmpdir()));
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('preserves complete report objects through the real MCP protocol', async (t) => {
    const server = new McpServer({ name: 'snapshot-diff-test', version: '1.0.0' });
    const client = new Client({ name: 'snapshot-diff-client', version: '1.0.0' });
    t.after(async () => { await client.close(); await server.close(); });
    registerSnapshotDiffTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const response = await client.callTool({ name: 'chart_snapshot_diff', arguments: { before: report(), after: report() } });
    assert.equal(response.isError, undefined);
    assert.equal(JSON.parse(response.content[0].text).quote.change, 0);
    const invalid = await client.callTool({ name: 'chart_snapshot_diff', arguments: { before: {}, after: {} } });
    assert.equal(invalid.isError, true);
  });
});
