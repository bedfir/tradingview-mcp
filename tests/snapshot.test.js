import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createSnapshot } from '../src/core/snapshot.js';
import { registerSnapshotTools } from '../src/tools/snapshot.js';
import { registerSnapshotDiffTools } from '../src/tools/snapshot_diff.js';
import { createSnapshotCommand } from '../src/cli/commands/snapshot.js';
import { snapshot } from '../src/core/index.js';

const state = () => ({ success: true, symbol: 'NASDAQ:AAPL', resolution: '60', chartType: 1, studies: [{ id: 'ema-1', name: 'EMA' }] });
const target = () => ({ id: 'chart-a', url: 'https://www.tradingview.com/chart/abc/', title: 'AAPL' });
function fixture(overrides = {}) {
  const calls = [];
  const _deps = {
    getState: async () => { calls.push('state'); return state(); },
    getTargetInfo: async () => { calls.push('target'); return target(); },
    getQuote: async (...args) => { calls.push(['quote', args]); return { success: true, symbol: 'NASDAQ:AAPL', last: 123 }; },
    getOhlcv: async (options) => { calls.push(['ohlcv', options]); return { success: true, bar_count: 20, open: 121, close: 123, high: 125, low: 120, range: 5, avg_volume: 1000 }; },
    getStudyValues: async () => { calls.push('indicators'); return { success: true, study_count: 0, studies: [] }; },
    now: () => new Date('2026-12-07T12:00:00Z'),
    ...overrides,
  };
  return { _deps, calls };
}

describe('active chart snapshot', () => {
  it('collects context and compact data without passing a symbol override', async () => {
    const { _deps, calls } = fixture();
    const report = await createSnapshot({ count: 20, _deps });
    assert.equal(report.success, true);
    assert.equal(report.schema_version, 1);
    assert.equal(report.partial, false);
    assert.deepEqual(report.errors, {});
    assert.deepEqual(report.chart, state());
    assert.deepEqual(report.target, { id: target().id });
    assert.equal(report.quote.last, 123);
    assert.equal(report.ohlcv.bar_count, 20);
    assert.deepEqual(report.indicators.studies, []);
    assert.deepEqual(calls.find((call) => call[0] === 'quote'), ['quote', []]);
    assert.deepEqual(calls.find((call) => call[0] === 'ohlcv'), ['ohlcv', { count: 20, summary: true }]);
    assert.deepEqual(calls.slice(0, 2), ['state', 'target']);
    assert.deepEqual(calls.slice(-2), ['state', 'target']);
    assert.equal(report.started_at, '2026-12-07T12:00:00.000Z');
    assert.equal(report.captured_at, '2026-12-07T12:00:00.000Z');
  });

  it('uses the default bar count', async () => {
    const { _deps, calls } = fixture();
    await createSnapshot({ _deps });
    assert.deepEqual(calls.find((call) => call[0] === 'ohlcv')[1], { count: 100, summary: true });
  });

  it('omits disabled sections and never invokes their readers', async () => {
    const { _deps, calls } = fixture();
    const report = await createSnapshot({ include_ohlcv: false, include_indicators: false, _deps });
    assert.equal('ohlcv' in report, false);
    assert.equal('indicators' in report, false);
    assert.ok(!calls.includes('indicators'));
    assert.ok(!calls.some((call) => Array.isArray(call) && call[0] === 'ohlcv'));
  });

  for (const count of [0, -1, 501, 2.5, NaN, Infinity, '20', null, true]) {
    it('rejects invalid count ' + String(count) + ' before reading TradingView', async () => {
      const { _deps, calls } = fixture();
      await assert.rejects(() => createSnapshot({ count, _deps }), /integer between 1 and 500/);
      assert.deepEqual(calls, []);
    });
  }

  it('validates boolean options before reading TradingView', async () => {
    const { _deps, calls } = fixture();
    await assert.rejects(() => createSnapshot({ include_ohlcv: 'false', _deps }), /must be booleans/);
    await assert.rejects(() => createSnapshot({ include_indicators: null, _deps }), /must be booleans/);
    assert.deepEqual(calls, []);
  });

  it('keeps successful sections and reports thrown or returned failures', async () => {
    const { _deps } = fixture({
      getOhlcv: () => { throw new Error('Bars unavailable'); },
      getStudyValues: async () => ({ success: false, error: 'Indicators unavailable' }),
    });
    const report = await createSnapshot({ _deps });
    assert.equal(report.partial, true);
    assert.equal(report.quote.last, 123);
    assert.equal(report.ohlcv, null);
    assert.equal(report.indicators, null);
    assert.deepEqual(report.errors, { ohlcv: 'Bars unavailable', indicators: 'Indicators unavailable' });
  });

  it('handles a reader returning no result', async () => {
    const { _deps } = fixture({ getStudyValues: async () => undefined });
    const report = await createSnapshot({ _deps });
    assert.equal(report.partial, true);
    assert.equal(report.errors.indicators, 'No successful data returned');
  });

  it('fails when all requested data sections fail', async () => {
    const { _deps } = fixture({ getQuote: async () => { throw new Error('Quote unavailable'); } });
    await assert.rejects(() => createSnapshot({ include_ohlcv: false, include_indicators: false, _deps }), /Could not collect snapshot data: quote: Quote unavailable/);
  });

  it('fails before data collection if the chart context is missing', async () => {
    const { _deps, calls } = fixture({ getState: async () => ({ success: true }) });
    await assert.rejects(() => createSnapshot({ _deps }), /active chart context/);
    assert.deepEqual(calls, []);
  });

  it('propagates an initial connection failure without collecting data', async () => {
    const { _deps, calls } = fixture({ getState: async () => { throw new Error('CDP connection failed'); } });
    await assert.rejects(() => createSnapshot({ _deps }), /CDP connection failed/);
    assert.deepEqual(calls, []);
  });

  it('rejects a missing target identity', async () => {
    const { _deps } = fixture({ getTargetInfo: async () => null });
    await assert.rejects(() => createSnapshot({ _deps }), /identify the active chart target/);
  });

  for (const [field, value] of [['symbol', 'NASDAQ:MSFT'], ['resolution', 'D'], ['chartType', 0], ['studies', []]]) {
    it('rejects a changed ' + field + ' without returning mixed data', async () => {
      let reads = 0;
      const { _deps } = fixture({ getState: async () => ++reads === 1 ? state() : { ...state(), [field]: value } });
      await assert.rejects(() => createSnapshot({ _deps }), /Chart changed during snapshot/);
    });
  }

  it('rejects a target change even when both charts have the same symbol', async () => {
    let reads = 0;
    const { _deps } = fixture({ getTargetInfo: async () => ({ ...target(), id: ++reads === 1 ? 'chart-a' : 'chart-b' }) });
    await assert.rejects(() => createSnapshot({ _deps }), /Chart changed during snapshot/);
  });

  it('does not mistake study ordering for a chart change', async () => {
    let reads = 0;
    const studies = [{ id: 'one', name: 'EMA' }, { id: 'two', name: 'RSI' }];
    const { _deps } = fixture({ getState: async () => ({ ...state(), studies: ++reads === 1 ? studies : [...studies].reverse() }) });
    assert.equal((await createSnapshot({ _deps })).partial, false);
  });

  it('rejects a mismatched quote even if the boundary chart state matches', async () => {
    const { _deps } = fixture({ getQuote: async () => ({ success: true, symbol: 'NASDAQ:MSFT', last: 456 }) });
    await assert.rejects(() => createSnapshot({ _deps }), /Quote symbol does not match/);
  });

  it('discards collected data if the final context check fails', async () => {
    let reads = 0;
    const { _deps } = fixture({ getState: async () => { if (++reads === 2) throw new Error('Chart closed'); return state(); } });
    await assert.rejects(() => createSnapshot({ _deps }), /Chart closed/);
  });
});

describe('snapshot MCP and CLI adapters', () => {
  it('exports collection through the public core namespace', () => {
    assert.equal(snapshot.createSnapshot, createSnapshot);
  });
  function tool(snapshot) {
    let registration;
    registerSnapshotTools({ tool: (...args) => { registration = args; } }, { snapshot });
    return registration;
  }

  it('exposes typed MCP options and forwards them to collection', async () => {
    const result = { success: true, partial: false };
    let received;
    const [name, description, schema, handler] = tool(async (options) => { received = options; return result; });
    assert.equal(name, 'chart_snapshot');
    assert.match(description, /Read-only/);
    assert.equal(schema.count.safeParse(500).success, true);
    assert.equal(schema.count.safeParse('20').success, false);
    assert.equal(schema.count.safeParse(0).success, false);
    assert.equal(schema.count.safeParse(1.5).success, false);
    assert.equal(schema.include_ohlcv.safeParse('false').success, false);
    const options = { count: 25, include_indicators: false };
    const response = await handler(options);
    assert.deepEqual(received, options);
    assert.deepEqual(JSON.parse(response.content[0].text), result);
    assert.equal(response.isError, undefined);
  });

  it('formats collection errors as MCP errors', async () => {
    const [, , , handler] = tool(async () => { throw new Error('Chart changed'); });
    const response = await handler({});
    assert.equal(response.isError, true);
    assert.deepEqual(JSON.parse(response.content[0].text), { success: false, error: 'Chart changed' });
  });

  it('maps CLI options and omission flags', async () => {
    let received;
    const command = createSnapshotCommand({ snapshot: async (options) => { received = options; return 'result'; } });
    assert.equal(await command.handler({ count: '50', 'no-indicators': true }, []), 'result');
    assert.deepEqual(received, { count: 50, include_ohlcv: true, include_indicators: false });
    await command.handler({}, []);
    assert.deepEqual(received, { count: 100, include_ohlcv: true, include_indicators: true });
    await command.handler({ 'no-ohlcv': true }, []);
    assert.equal(received.include_ohlcv, false);
  });

  it('rejects unknown flags, flag values and positionals without collecting', () => {
    const command = createSnapshotCommand({ snapshot: () => { assert.fail('Must not collect'); } });
    assert.throws(() => command.handler({ symbol: 'AAPL' }, []), /Unknown snapshot option/);
    assert.throws(() => command.handler({}, ['AAPL']), /no positional arguments/);
    assert.throws(() => command.handler({ 'no-ohlcv': 'false' }, []), /boolean flag/);
    for (const count of [true, '0x10', '1e2', '1.5', '']) {
      assert.throws(() => command.handler({ count }, []), /decimal integer/);
    }
  });

  it('is wired into CLI help without connecting to TradingView', () => {
    const output = execFileSync(process.execPath, [fileURLToPath(new URL('../src/cli/index.js', import.meta.url)), 'snapshot', '--help'], { encoding: 'utf8', timeout: 15000 });
    assert.match(output, /Usage: tv snapshot/);
    assert.match(output, /--count/);
    assert.match(output, /--no-ohlcv/);
    assert.match(output, /--no-indicators/);
    assert.match(output, /--output/);
  });

  it('rejects missing CLI count values before connecting to TradingView', () => {
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    for (const flag of ['--count', '-n']) {
      assert.throws(() => execFileSync(process.execPath, [cli, 'snapshot', flag], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }),
        (error) => error.status === 1 && /decimal integer/.test(error.stderr.toString()));
    }
  });

  it('rejects a flag swallowed by --output without collecting or creating a file', (t) => {
    const path = mkdtempSync(join(tmpdir(), 'tv-snapshot-output-'));
    t.after(() => {
      assert.equal(dirname(resolve(path)), resolve(tmpdir()));
      rmSync(path, { recursive: true, force: true });
    });
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    for (const args of [['--output', '--no-indicators'], ['-o', '--help']]) {
      assert.throws(() => execFileSync(process.execPath, [cli, 'snapshot', ...args], { cwd: path, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }),
        (error) => error.status === 1 && /not another option/.test(error.stderr.toString()));
    }
    assert.deepEqual(readdirSync(path), []);
  });

  it('lists, validates and calls the tool through a real MCP client/server pair', async (t) => {
    const server = new McpServer({ name: 'snapshot-test', version: '1.0.0' });
    const client = new Client({ name: 'snapshot-test-client', version: '1.0.0' });
    t.after(async () => { await client.close(); await server.close(); });
    let invocations = 0;
    registerSnapshotTools(server, {
      snapshot: async (options) => {
        invocations++;
        return createSnapshot({ ...options, _deps: fixture()._deps });
      },
    });
    registerSnapshotDiffTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tools = await client.listTools();
    const definition = tools.tools.find(({ name }) => name === 'chart_snapshot');
    assert.ok(definition);
    assert.equal(definition.inputSchema.properties.count.maximum, 500);
    const response = await client.callTool({ name: 'chart_snapshot', arguments: { count: 20, include_indicators: false } });
    const report = JSON.parse(response.content[0].text);
    assert.equal(report.success, true);
    assert.equal(report.quote.last, 123);
    assert.equal(report.ohlcv.bar_count, 20);
    assert.equal('indicators' in report, false);
    const compared = await client.callTool({ name: 'chart_snapshot_diff', arguments: { before: report, after: report } });
    assert.equal(compared.isError, undefined);
    assert.equal(JSON.parse(compared.content[0].text).quote.change, 0);
    assert.equal(invocations, 1);
    const invalid = await client.callTool({ name: 'chart_snapshot', arguments: { count: 501 } });
    assert.equal(invalid.isError, true);
    assert.equal(invocations, 1, 'Invalid MCP input must not reach the reader');
  });
});
