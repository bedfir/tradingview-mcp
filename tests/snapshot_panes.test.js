import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPaneSnapshots } from '../src/core/snapshot_panes.js';
import { createSnapshotCommand } from '../src/cli/commands/snapshot.js';
import { registerSnapshotTools } from '../src/tools/snapshot.js';
import { snapshotPanes } from '../src/core/index.js';

const PANES = [
  { index: 0, symbol: 'CME_MINI:MES1!', resolution: '1D' }, { index: 1, symbol: 'CME_MINI:MES1!', resolution: '1W' },
  { index: 2, symbol: 'TVC:DXY', resolution: '1D' }, { index: 3, symbol: 'CME_MINI:MNQ1!', resolution: '1W' },
];
function fixture({ panes = PANES, active = 0, failFocus = [], failSnapshot = [], wrongChart = [], badRestore = false } = {}) {
  const calls = [];
  let focused = active;
  const layout = () => ({ success: true, layout: '4', layout_name: '2x2 grid', chart_count: panes.length, active_index: focused, panes });
  const _deps = {
    list: async () => layout(),
    focus: async ({ index }) => {
      calls.push('focus:' + index);
      if (failFocus.includes(index)) throw new Error('focus failed ' + index);
      if (!(badRestore && index === active)) focused = index;
      return { success: true, focused_index: index };
    },
    snapshot: async (options) => {
      calls.push('snapshot:' + focused);
      if (failSnapshot.includes(focused)) throw new Error('read failed ' + focused);
      const symbol = wrongChart.includes(focused) ? 'OTHER:SYM' : panes[focused].symbol;
      return { success: true, schema_version: 1, partial: false, chart: { symbol, resolution: panes[focused].resolution }, options, errors: {} };
    },
    sleep: async () => {},
    now: () => new Date('2026-12-08T19:00:00Z'),
  };
  return { _deps, calls };
}

describe('all-pane snapshot', () => {
  it('reads every pane in order, restores the focused pane and verifies each chart', async () => {
    assert.equal(snapshotPanes.createPaneSnapshots, createPaneSnapshots);
    const { _deps, calls } = fixture({ active: 2 });
    const report = await createPaneSnapshots({ count: 20, include_indicators: false, _deps });
    assert.equal(report.success, true);
    assert.equal(report.mode, 'all_panes');
    assert.equal(report.partial, false);
    assert.equal(report.restored, true);
    assert.equal(report.original_active_index, 2);
    assert.equal(report.pane_count, 4);
    assert.deepEqual(report.layout, { code: '4', name: '2x2 grid', chart_count: 4 });
    assert.deepEqual(report.panes.map(p => p.snapshot.chart.symbol), PANES.map(p => p.symbol));
    assert.ok(report.panes.every(p => p.verified && p.error === null));
    assert.deepEqual(report.panes[0].snapshot.options, { count: 20, include_ohlcv: true, include_indicators: false });
    assert.deepEqual(calls, ['focus:0', 'snapshot:0', 'focus:1', 'snapshot:1', 'focus:2', 'snapshot:2', 'focus:3', 'snapshot:3', 'focus:2']);
  });

  it('keeps going after a failing pane and reports it as partial', async () => {
    const { _deps } = fixture({ failFocus: [1], failSnapshot: [3] });
    const report = await createPaneSnapshots({ _deps });
    assert.equal(report.partial, true);
    assert.equal(report.restored, true);
    assert.match(report.panes[1].error, /focus failed 1/);
    assert.equal(report.panes[1].snapshot, null);
    assert.match(report.panes[3].error, /read failed 3/);
    assert.equal(report.panes[0].verified, true);
    assert.equal(report.panes[2].verified, true);
  });

  it('flags a pane whose focused chart is not the listed one', async () => {
    const { _deps } = fixture({ wrongChart: [2] });
    const report = await createPaneSnapshots({ _deps });
    assert.equal(report.partial, true);
    assert.equal(report.panes[2].verified, false);
    assert.match(report.panes[2].error, /does not match the listed pane symbol/);
  });

  it('reports a failed focus restore instead of claiming success', async () => {
    const { _deps } = fixture({ active: 0, badRestore: true });
    const report = await createPaneSnapshots({ _deps });
    assert.equal(report.restored, false);
    assert.equal(report.partial, true);
    assert.match(report.restore_error, /not the active pane/);
  });

  it('needs no focus change for a single pane and fails when nothing can be read', async () => {
    const one = fixture({ panes: [PANES[0]] });
    const report = await createPaneSnapshots({ _deps: one._deps });
    assert.equal(report.pane_count, 1);
    assert.equal(report.restored, true);
    assert.deepEqual(one.calls, ['snapshot:0']);
    const none = fixture({ failSnapshot: [0, 1, 2, 3] });
    await assert.rejects(createPaneSnapshots({ _deps: none._deps }), /Could not snapshot any pane/);
    assert.equal(none.calls.at(-1), 'focus:0');
  });

  it('validates options', async () => {
    for (const options of [{ count: 0 }, { count: 501 }, { include_ohlcv: 'yes' }, { settle_ms: -1 }, { settle_ms: 5001 }]) {
      await assert.rejects(createPaneSnapshots({ ...options, _deps: fixture()._deps }), /must be|between/, JSON.stringify(options));
    }
  });

  it('is selected by chart_snapshot panes=all over MCP and by tv snapshot --panes all', async () => {
    const seen = [];
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerSnapshotTools(server, {
      snapshot: async (o) => { seen.push(['active', o]); return { success: true, mode: 'active' }; },
      paneSnapshots: async (o) => { seen.push(['all', o]); return { success: true, mode: 'all_panes' }; },
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'c', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const tools = await client.listTools();
    const schema = tools.tools.find(t => t.name === 'chart_snapshot').inputSchema.properties.panes;
    assert.deepEqual(schema.enum, ['active', 'all']);
    await client.callTool({ name: 'chart_snapshot', arguments: { count: 5 } });
    const all = await client.callTool({ name: 'chart_snapshot', arguments: { count: 5, panes: 'all' } });
    assert.equal(JSON.parse(all.content[0].text).mode, 'all_panes');
    const bad = await client.callTool({ name: 'chart_snapshot', arguments: { panes: 'some' } });
    assert.equal(bad.isError, true);
    assert.deepEqual(seen.map(([m, o]) => [m, o.panes]), [['active', undefined], ['all', undefined]]);
    await client.close();

    const calls = [];
    const command = createSnapshotCommand({
      snapshot: async () => { calls.push('active'); return { success: true }; },
      paneSnapshots: async (o) => { calls.push(['all', o]); return { success: true }; },
    });
    await command.handler({ panes: 'all', count: '7', 'no-indicators': true });
    assert.deepEqual(calls, [['all', { count: 7, include_ohlcv: true, include_indicators: false }]]);
    await command.handler({ panes: 'active' });
    assert.equal(calls.at(-1), 'active');
    assert.throws(() => command.handler({ panes: 'some' }), /must be active or all/);
    assert.throws(() => command.handler({ panes: 'all', output: 'x.json' }), error => /cannot be combined/.test(error.message) && error.exitCode === 1);
  });
});
