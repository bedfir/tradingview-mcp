/**
 * Range report: offline tests with a fake chart and fake drawings.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getRangeReport } from '../src/core/range.js';
import { createRangeCommand } from '../src/cli/commands/range.js';
import { registerRangeTools } from '../src/tools/range.js';

const INSIDE = [
  [1000, 105, 108, 102, 107, 10],
  [1060, 107, 111, 106, 110, 20],
  [1120, 110, 112, 108, 109, 30],
  [1180, 109, 109, 101, 102, 40],
  [1240, 102, 104, 100, 103, 50],
];

function fake({ shapes, points, data, state } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      listDrawings: async () => ({ success: true, shapes: shapes || [{ id: 'r1', name: 'rectangle' }] }),
      getProperties: async ({ entity_id }) => {
        calls.push(entity_id);
        return { success: true, points: points || [{ time: 1240, price: 100 }, { time: 1000, price: 110 }] };
      },
      getState: async () => state || { success: true, symbol: 'CME_MINI:ES1!', resolution: '60' },
      evaluate: async () => (data === undefined
        ? { first_time: 1000, last_time: 1360, inside: INSIDE, after: [[1300, 103, 106, 102, 105, 5], [1360, 105, 113, 104, 112, 6]], inside_truncated: false }
        : data),
    },
  };
}

describe('getRangeReport', () => {
  it('measures the rectangle and detects the breakout', async () => {
    const chart = fake();
    const report = await getRangeReport({ _deps: chart.deps });
    assert.equal(report.success, true);
    assert.equal(report.entity_id, 'r1');
    assert.equal(report.symbol, 'CME_MINI:ES1!');
    assert.equal(report.resolution, '60');
    assert.deepEqual(report.zone, { top: 110, bottom: 100, height: 10 });
    assert.equal(report.period.bars, 5);
    assert.equal(report.period.from_iso, '1970-01-01T00:16:40.000Z');
    assert.deepEqual(report.research_window, { from_date: '1970-01-01', to_date: '1970-01-01' });
    assert.deepEqual(report.measured, {
      open: 105, close: 103, high: 112, low: 100, range: 12, change: -2, change_pct: -1.9, direction: 'down',
      total_volume: 150, avg_volume: 30, closes_inside_zone: 5, closes_above_zone: 0, closes_below_zone: 0,
    });
    assert.equal(report.breakout.direction, 'above');
    assert.equal(report.breakout.bars_after_range, 2);
    assert.equal(report.breakout.close, 112);
    assert.equal(report.coverage.range_starts_before_loaded_history, false);
  });

  it('detects a breakout below and reports none when price stays in the zone', async () => {
    const below = fake({ data: { first_time: 1000, inside: INSIDE, after: [[1300, 1, 1, 1, 99, 1]] } });
    assert.equal((await getRangeReport({ _deps: below.deps })).breakout.direction, 'below');
    const none = fake({ data: { first_time: 1000, inside: INSIDE, after: [[1300, 1, 1, 1, 105, 1]] } });
    const report = await getRangeReport({ _deps: none.deps });
    assert.equal(report.breakout, null);
    assert.equal(report.bars_checked_after, 1);
  });

  it('uses the most recent rectangle by default and lists the others', async () => {
    const chart = fake({ shapes: [{ id: 'h', name: 'horizontal_line' }, { id: 'a', name: 'rectangle' }, { id: 'b', name: 'rectangle' }] });
    const report = await getRangeReport({ _deps: chart.deps });
    assert.equal(report.entity_id, 'b');
    assert.deepEqual(report.other_ranges, ['a']);
    const explicit = await getRangeReport({ entity_id: 'a', _deps: chart.deps });
    assert.equal(explicit.entity_id, 'a');
    assert.deepEqual(chart.calls, ['b', 'a']);
  });

  it('accepts date and price range, date range and price range tools and reports the tool', async () => {
    for (const name of ['LineToolDateAndPriceRange', 'date_and_price_range', 'LineToolDateRange', 'LineToolPriceRange', 'LineToolRectangle']) {
      const chart = fake({ shapes: [{ id: 'x', name }] });
      const report = await getRangeReport({ _deps: chart.deps });
      assert.equal(report.entity_id, 'x', name);
      assert.equal(report.tool, name);
    }
    const trend = fake({ shapes: [{ id: 't', name: 'LineToolTrendLine' }, { id: 'f', name: 'LineToolFibRetracement' }] });
    await assert.rejects(getRangeReport({ _deps: trend.deps }), /No range drawing found/);
  });

  it('flags a rectangle that starts before the loaded history', async () => {
    const chart = fake({ data: { first_time: 1100, inside: INSIDE.slice(2), after: [] } });
    const report = await getRangeReport({ _deps: chart.deps });
    assert.equal(report.coverage.range_starts_before_loaded_history, true);
  });

  it('fails with clear messages', async () => {
    const reject = (options, pattern) => assert.rejects(getRangeReport(options), pattern);
    await reject({ _deps: fake({ shapes: [{ id: 'h', name: 'horizontal_line' }] }).deps }, /No range drawing found/);
    await reject({ entity_id: 'zzz', _deps: fake().deps }, /Drawing not found: zzz/);
    await reject({ entity_id: 'h', _deps: fake({ shapes: [{ id: 'h', name: 'horizontal_line' }] }).deps }, /not a range drawing/);
    await reject({ entity_id: '  ', _deps: fake().deps }, /non-empty string/);
    await reject({ _deps: fake({ points: [{ time: 1, price: 1 }] }).deps }, /two corner points/);
    await reject({ _deps: fake({ points: [{ time: 'x', price: 1 }, { time: 2, price: 2 }] }).deps }, /invalid corner points/);
    await reject({ _deps: fake({ data: null }).deps }, /Could not read bars/);
    await reject({ _deps: fake({ data: { first_time: 1, inside: [], after: [] } }).deps }, /No bars found inside the range/);
  });
});

describe('range MCP tool and CLI command', () => {
  it('registers range_report, returns JSON and reports errors with isError', async () => {
    const tools = new Map();
    let received;
    registerRangeTools({ tool: (name, description, schema, handler) => tools.set(name, { description, schema, handler }) }, {
      range: async (options) => { received = options; if (options.entity_id === 'bad') throw new Error('boom'); return { success: true }; },
    });
    const { handler, description } = tools.get('range_report');
    assert.match(description, /Read-only/);
    const ok = await handler({ entity_id: 'r1' });
    assert.deepEqual(received, { entity_id: 'r1' });
    assert.equal(JSON.parse(ok.content[0].text).success, true);
    const failed = await handler({ entity_id: 'bad' });
    assert.equal(failed.isError, true);
    assert.equal(JSON.parse(failed.content[0].text).error, 'boom');
  });

  it('CLI forwards the optional id and rejects bad input with exit code 1', async () => {
    let received;
    const command = createRangeCommand({ range: async (options) => { received = options; return { success: true }; } });
    await command.handler({}, []);
    assert.deepEqual(received, { entity_id: undefined });
    await command.handler({}, ['r1']);
    assert.deepEqual(received, { entity_id: 'r1' });
    for (const [options, positionals, pattern] of [[{}, ['a', 'b'], /Usage: tv range-report/], [{ bogus: true }, [], /Unknown range-report option/]]) {
      assert.throws(() => command.handler(options, positionals), (error) => pattern.test(error.message) && error.exitCode === 1);
    }
  });
});