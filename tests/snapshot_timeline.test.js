import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { summarizeSnapshots } from '../src/core/snapshot_timeline.js';
import { registerSnapshotTimelineTools } from '../src/tools/snapshot_timeline.js';
import { saveSnapshot } from '../src/core/snapshot_store.js';
import { snapshot } from '../src/core/index.js';

function report(minute, overrides = {}) {
  return {
    schema_version: 1, success: true, partial: false,
    captured_at: new Date(Date.UTC(2026, 11, 7, 12, minute)).toISOString(),
    target: { id: 'target-a' },
    chart: { symbol: 'NASDAQ:AAPL', resolution: '60', chartType: 1, studies: [{ id: 'ema-1', name: 'EMA' }] },
    quote: { success: true, symbol: 'NASDAQ:AAPL', last: 100 + minute * 5 },
    ohlcv: { success: true, bar_count: 100, period: { from: 1000, to: 2000 }, open: 90, close: 100, high: 102, low: 88, range: 14, avg_volume: 1000 },
    indicators: { success: true, studies: [{ id: 'ema-1', name: 'EMA', inputs: { length: 20 }, values: { EMA: String(99 + minute) } }] },
    ...overrides,
  };
}

describe('saved snapshot timeline', () => {
  it('exports the public API and sorts complete reports without mutating input', () => {
    assert.equal(snapshot.summarizeSnapshots, summarizeSnapshots);
    const reports = [report(2), report(0), report(1)];
    const original = JSON.stringify(reports);
    const timeline = summarizeSnapshots({ reports });
    assert.equal(timeline.partial, false);
    assert.equal(timeline.snapshot_count, 3);
    assert.equal(timeline.from, report(0).captured_at);
    assert.equal(timeline.to, report(2).captured_at);
    assert.deepEqual(timeline.quote.points.map(({ last }) => last), [100, 105, 110]);
    assert.deepEqual(timeline.quote.summary, { sample_count: 3, first_at: report(0).captured_at, last_at: report(2).captured_at,
      first: 100, last: 110, min: 100, max: 110, net_change: 10, change_pct: 10 });
    assert.deepEqual(timeline.indicators[0].points.map(({ numeric_value }) => numeric_value), [99, 100, 101]);
    assert.deepEqual(timeline.gaps, []);
    assert.equal(JSON.stringify(reports), original);
  });

  it('rejects invalid counts, malformed reports and duplicate timestamps', () => {
    for (const reports of [undefined, [], [report(0)], Array(101).fill(report(0))]) {
      assert.throws(() => summarizeSnapshots({ reports }), /between 2 and 100/);
    }
    for (const max_series of [0, 501, 1.5, '2', null]) {
      assert.throws(() => summarizeSnapshots({ reports: [report(0), report(1)], max_series }), /max_series/);
    }
    assert.throws(() => summarizeSnapshots({ reports: [report(0), report(0)] }), /distinct/);
    assert.throws(() => summarizeSnapshots({ reports: [report(0), {}] }), /schema-version-1/);
    assert.throws(() => summarizeSnapshots({ reports: [report(0), report(1, { target: {} })] }), /target ID/);
  });

  for (const [field, value] of [['symbol', 'NASDAQ:MSFT'], ['resolution', 'D'], ['chartType', 0]]) {
    it('rejects mixed chart ' + field, () => {
      const last = report(1);
      last.chart[field] = value;
      if (field === 'symbol') last.quote.symbol = value;
      assert.throws(() => summarizeSnapshots({ reports: [report(0), last] }), /different chart/);
    });
  }

  it('keeps explicit quote gaps and labels summary coverage', () => {
    const timeline = summarizeSnapshots({ reports: [report(0, { quote: null, partial: true }), report(1)] });
    assert.equal(timeline.partial, true);
    assert.equal(timeline.quote.points[0].last, null);
    assert.equal(timeline.quote.summary.sample_count, 1);
    assert.equal(timeline.quote.summary.first_at, report(1).captured_at);
    assert.equal(timeline.quote.summary.net_change, null);
    assert.ok(timeline.gaps.some(({ section }) => section === 'quote'));
  });

  it('keeps usable quotes if an indicator section has invalid identities', () => {
    const invalid = report(1, { indicators: { success: true, studies: [{ id: null, values: { EMA: '100' } }] } });
    const timeline = summarizeSnapshots({ reports: [report(0), invalid] });
    assert.equal(timeline.quote.summary.net_change, 5);
    assert.equal(timeline.indicators[0].points[1].reason, 'section_unavailable');
    assert.equal(timeline.partial, true);
    assert.match(timeline.gaps.find(({ section }) => section === 'indicators').reason, /stable string IDs/);
  });

  it('distinguishes missing displayed values from absent chart membership', () => {
    const missing = report(1, { indicators: { success: true, studies: [] } });
    const unavailable = summarizeSnapshots({ reports: [report(0), missing] });
    assert.equal(unavailable.indicators[0].points[1].reason, 'study_values_unavailable');
    assert.equal(unavailable.partial, true);
    assert.ok(!unavailable.markers.some(({ type }) => type === 'indicator_removed'));
    const removed = report(1, { chart: { ...missing.chart, studies: [] }, indicators: { success: true, studies: [] } });
    const changed = summarizeSnapshots({ reports: [report(0), removed] });
    assert.equal(changed.indicators[0].points[1].reason, 'not_on_chart');
    assert.equal(changed.partial, false);
    assert.ok(changed.markers.some(({ type }) => type === 'indicator_removed'));
  });

  it('marks membership, input and OHLCV window changes', () => {
    const last = report(1);
    last.ohlcv.bar_count = 50;
    last.chart.studies.push({ id: 'rsi-1', name: 'RSI' });
    last.indicators.studies[0].inputs.length = 50;
    last.indicators.studies.push({ id: 'rsi-1', name: 'RSI', inputs: {}, values: { RSI: '55' } });
    const timeline = summarizeSnapshots({ reports: [report(0), last] });
    assert.deepEqual(timeline.markers.map(({ type }) => type).sort(), ['indicator_added', 'indicator_inputs_changed', 'ohlcv_bar_count_changed']);
    assert.equal(timeline.indicators.find(({ id }) => id === 'rsi-1').points[0].reason, 'not_on_chart');
  });

  it('identifies observed input changes across an intermediate value gap', () => {
    const last = report(2);
    last.indicators.studies[0].inputs.length = 50;
    const timeline = summarizeSnapshots({ reports: [last, report(1, { indicators: null, partial: true }), report(0)] });
    const marker = timeline.markers.find(({ type }) => type === 'indicator_inputs_changed');
    assert.equal(marker.captured_at, report(2).captured_at);
    assert.equal(marker.before_at, report(0).captured_at);
  });

  it('preserves last-known inputs across null or omitted input metadata', () => {
    for (const inputs of [null, undefined]) {
      const missing = report(1);
      missing.indicators.studies[0].inputs = inputs;
      const unchanged = summarizeSnapshots({ reports: [report(0), missing, report(2)] });
      assert.ok(!unchanged.markers.some(({ type }) => type === 'indicator_inputs_changed'));
      const last = report(2);
      last.indicators.studies[0].inputs.length = 50;
      const changed = summarizeSnapshots({ reports: [report(0), missing, last] });
      const markers = changed.markers.filter(({ type }) => type === 'indicator_inputs_changed');
      assert.equal(markers.length, 1);
      assert.equal(markers[0].before_at, report(0).captured_at);
      assert.equal(markers[0].captured_at, last.captured_at);
    }
  });

  it('ignores input key ordering and does not infer removals from contradictory metadata', () => {
    const first = report(0);
    first.indicators.studies[0].inputs = { length: 20, source: 'close' };
    const last = report(1);
    last.indicators.studies[0].inputs = { source: 'close', length: 20 };
    last.chart.studies = [];
    const timeline = summarizeSnapshots({ reports: [first, last] });
    assert.deepEqual(timeline.markers, []);
    assert.equal(timeline.partial, true);
    assert.match(timeline.gaps.find(({ section }) => section === 'membership').reason, /contradicts/);
  });

  it('separates indicator identities across CDP targets', () => {
    const timeline = summarizeSnapshots({ reports: [report(0), report(1, { target: { id: 'target-b' } })] });
    assert.equal(timeline.series_total, 2);
    assert.deepEqual(timeline.indicators.map(({ target_id }) => target_id), ['target-a', 'target-b']);
    assert.equal(timeline.indicators[0].points[1].reason, 'different_target');
    assert.equal(timeline.markers[0].type, 'target_changed');
    assert.equal(timeline.partial, false);
  });

  it('bounds indicator series explicitly and preserves textual values', () => {
    const first = report(0);
    first.indicators.studies[0].values = { B: 'Buy', A: '−1.25' };
    const timeline = summarizeSnapshots({ reports: [first, report(1)], max_series: 1 });
    assert.equal(timeline.series_total, 3);
    assert.equal(timeline.series_count, 1);
    assert.equal(timeline.series_truncated, true);
    assert.equal(timeline.partial, true);
    assert.equal(timeline.indicators[0].field, 'A');
    assert.equal(timeline.indicators[0].points[0].value, '−1.25');
    assert.equal(timeline.indicators[0].points[0].numeric_value, -1.25);
  });

  it('handles negative quote baselines and timelines with no quote data', () => {
    const first = report(0, { quote: { success: true, symbol: 'NASDAQ:AAPL', last: -10 } });
    const last = report(1, { quote: { success: true, symbol: 'NASDAQ:AAPL', last: -5 } });
    assert.equal(summarizeSnapshots({ reports: [first, last] }).quote.summary.change_pct, 50);
    const onlyIndicators = summarizeSnapshots({ reports: [report(0, { quote: null }), report(1, { quote: null })] });
    assert.equal(onlyIndicators.quote.summary, null);
    assert.equal(onlyIndicators.partial, true);
    assert.throws(() => summarizeSnapshots({ reports: [report(0, { quote: null, indicators: null }), report(1, { quote: null, indicators: null })] }), /No quote or indicator values/);
  });

  it('supports 100 snapshots and empty indicator lists without artificial gaps', () => {
    const reports = Array.from({ length: 100 }, (_, i) => report(i, { chart: { ...report(0).chart, studies: [] }, indicators: { success: true, studies: [] } }));
    const timeline = summarizeSnapshots({ reports });
    assert.equal(timeline.snapshot_count, 100);
    assert.equal(timeline.series_count, 0);
    assert.equal(timeline.partial, false);
  });

  it('does not emit false membership markers when values contradict absence', () => {
    const emptyValues = { success: true, studies: [] };
    const absentMembership = { ...report(0).chart, studies: [] };
    for (const reports of [
      [report(0, { indicators: emptyValues }), report(1, { chart: absentMembership })],
      [report(0, { chart: absentMembership }), report(1, { indicators: emptyValues })],
    ]) {
      const timeline = summarizeSnapshots({ reports });
      assert.ok(!timeline.markers.some(({ type }) => ['indicator_added', 'indicator_removed'].includes(type)));
      assert.ok(timeline.gaps.some(({ section }) => section === 'membership'));
      assert.equal(timeline.partial, true);
    }
  });

  it('keeps a genuine RSI addition when an EMA has contradictory membership', () => {
    const first = report(0, { indicators: { success: true, studies: [] } });
    const last = report(1);
    last.chart.studies = [{ id: 'rsi-1', name: 'RSI' }];
    last.indicators.studies.push({ id: 'rsi-1', name: 'RSI', values: { RSI: '55' } });
    const timeline = summarizeSnapshots({ reports: [first, last] });
    assert.deepEqual(timeline.markers.filter(({ type }) => type === 'indicator_added').map(({ id }) => id), ['rsi-1']);
    assert.ok(!timeline.markers.some(({ type }) => type === 'indicator_removed'));
    assert.equal(timeline.partial, true);
  });

  it('tracks membership across target switches and unknown membership samples', () => {
    const first = report(0);
    const removed = report(2, { chart: { ...first.chart, studies: [] }, indicators: { success: true, studies: [] } });
    const timeline = summarizeSnapshots({ reports: [first, report(1, { target: { id: 'target-b' } }), removed] });
    const marker = timeline.markers.find(({ type }) => type === 'indicator_removed');
    assert.equal(marker.before_at, first.captured_at);
    assert.equal(marker.captured_at, removed.captured_at);
    assert.equal(marker.target_id, 'target-a');
    const added = report(2);
    added.chart.studies.push({ id: 'rsi-1', name: 'RSI' });
    added.indicators.studies.push({ id: 'rsi-1', name: 'RSI', values: { RSI: '55' } });
    const unknown = report(1, { chart: { ...first.chart, studies: undefined } });
    const sparse = summarizeSnapshots({ reports: [first, unknown, added] });
    assert.equal(sparse.markers.find(({ type }) => type === 'indicator_added').before_at, first.captured_at);
    assert.ok(sparse.gaps.some(({ captured_at, section }) => captured_at === unknown.captured_at && section === 'membership'));
  });

  it('does not trust absence for a study whose values were seen outside membership', () => {
    const chart = { ...report(0).chart, studies: [] };
    const timeline = summarizeSnapshots({ reports: [report(0, { chart }), report(1, { chart, indicators: { success: true, studies: [] } })] });
    assert.equal(timeline.indicators[0].points[1].reason, 'study_values_unavailable');
    assert.equal(timeline.partial, true);
    const consistent = summarizeSnapshots({ reports: [report(0, { chart }), report(1, { chart })] });
    assert.equal(consistent.partial, false);
  });

  it('tracks per-target input and bar-count changes across gaps, sorts gaps and uses the latest study name', () => {
    const first = report(0);
    first.indicators.studies[0].values.oldField = '1';
    const middle = report(1, { target: { id: 'target-b' }, quote: null, ohlcv: null });
    const last = report(2);
    last.ohlcv.bar_count = 50;
    last.indicators.studies[0].inputs.length = 50;
    last.indicators.studies[0].name = 'Renamed EMA';
    const timeline = summarizeSnapshots({ reports: [first, middle, last] });
    const inputs = timeline.markers.filter(({ type }) => type === 'indicator_inputs_changed');
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].target_id, 'target-a');
    assert.equal(inputs[0].before_at, first.captured_at);
    assert.equal(timeline.markers.find(({ type }) => type === 'ohlcv_bar_count_changed').before_at, first.captured_at);
    assert.equal(timeline.indicators.find(({ field }) => field === 'oldField').name, 'Renamed EMA');
    const times = timeline.gaps.map(({ captured_at }) => captured_at);
    assert.deepEqual(times, [...times].sort());
    const gap = report(1, { ohlcv: null });
    assert.equal(summarizeSnapshots({ reports: [first, gap, last] }).markers.find(({ type }) => type === 'ohlcv_bar_count_changed').before_at, first.captured_at);
  });

  it('emits complete CLI JSON larger than 1 MiB, including a real shell pipe on POSIX', (t) => {
    const path = mkdtempSync(join(tmpdir(), 'tv-timeline-large-'));
    t.after(() => { assert.equal(dirname(resolve(path)), resolve(tmpdir())); rmSync(path, { recursive: true, force: true }); });
    const reports = Array.from({ length: 20 }, (_, i) => {
      const item = report(i);
      item.indicators.studies[0].values = Object.fromEntries(Array.from({ length: 500 }, (_, field) => ['field_' + field, '0.' + '1'.repeat(100)]));
      return item;
    });
    const paths = reports.map((item, index) => {
      const output = join(path, index + '.json');
      saveSnapshot({ report: item, output });
      return output;
    });
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const output = execFileSync(process.execPath, [cli, 'snapshot-timeline', '--max-series', '500', ...paths], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000 });
    const expected = JSON.stringify(summarizeSnapshots({ reports, max_series: 500 }), null, 2) + '\n';
    assert.ok(Buffer.byteLength(output) > 1024 * 1024);
    assert.equal(Buffer.byteLength(output), Buffer.byteLength(expected));
    assert.equal(JSON.parse(output).series_count, 500);
    if (process.platform !== 'win32') {
      const count = execFileSync('bash', ['-o', 'pipefail', '-c', '"$1" "$2" snapshot-timeline --max-series 500 "$3"/*.json | wc -c', 'timeline-pipe', process.execPath, cli, path], { encoding: 'utf8', timeout: 30000 });
      assert.equal(Number(count.trim()), Buffer.byteLength(expected));
    }
  });

  it('reads actual saved files through the CLI and keeps file errors offline', (t) => {
    const path = mkdtempSync(join(tmpdir(), 'tv-snapshot-timeline-'));
    t.after(() => { assert.equal(dirname(resolve(path)), resolve(tmpdir())); rmSync(path, { recursive: true, force: true }); });
    const first = join(path, 'first capture\'s.json');
    const last = join(path, 'last capture.json');
    saveSnapshot({ report: report(0), output: first });
    saveSnapshot({ report: report(1), output: last });
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const run = (...args) => execFileSync(process.execPath, [cli, 'snapshot-timeline', ...args], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(JSON.parse(run(last, first)).quote.summary.net_change, 5);
    assert.equal(JSON.parse(run('--max-series', '1', first, last)).series_count, 1);
    assert.throws(() => run('--max-series'), (error) => error.status === 1 && /decimal integer/.test(error.stderr.toString()));
    assert.throws(() => run(first), (error) => error.status === 1 && /Usage:/.test(error.stderr.toString()));
    const invalid = join(path, 'cdp-connection.json');
    writeFileSync(invalid, '{');
    assert.throws(() => run(first, invalid), (error) => error.status === 1 && /snapshot JSON/.test(error.stderr.toString()));
    assert.match(run('--help'), /--max-series/);
  });

  it('exposes and validates the tool over the actual in-memory MCP protocol', async (t) => {
    const server = new McpServer({ name: 'timeline-test', version: '1.0.0' });
    const client = new Client({ name: 'timeline-client', version: '1.0.0' });
    t.after(async () => { await client.close(); await server.close(); });
    registerSnapshotTimelineTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some(({ name }) => name === 'chart_snapshot_timeline'));
    const response = await client.callTool({ name: 'chart_snapshot_timeline', arguments: { reports: [report(1), report(0)] } });
    assert.equal(response.isError, undefined);
    assert.equal(JSON.parse(response.content[0].text).quote.summary.net_change, 5);
    for (const reports of [[report(0)], [report(0), report(0)]]) {
      const invalid = await client.callTool({ name: 'chart_snapshot_timeline', arguments: { reports } });
      assert.equal(invalid.isError, true);
    }
  });
});
