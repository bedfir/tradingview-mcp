/**
 * Alerts from Pine levels: offline tests with fake chart data and a fake alert API.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { alertsFromLevels } from '../src/core/alert_levels.js';
import { createAlertLevelsCommand } from '../src/cli/commands/alert_levels.js';
import { registerAlertLevelTools } from '../src/tools/alert_levels.js';

function fake({ studies, last = 100, existing = [], createResult, listFails = false } = {}) {
  const created = [];
  return {
    created,
    deps: {
      getState: async () => ({ success: true, symbol: 'CME_MINI:MNQ1!' }),
      getQuote: async () => ({ success: true, last }),
      getPineLines: async ({ study_filter } = {}) => ({
        success: true,
        studies: (studies || [
          { name: 'Levels A', horizontal_levels: [130, 101, 95, 80] },
          { name: 'Levels B', horizontal_levels: [101, 110] },
        ]).filter((s) => !study_filter || s.name.includes(study_filter)),
      }),
      listAlerts: async () => { if (listFails) throw new Error('offline'); return { success: true, alerts: existing }; },
      createAlert: async (args) => { created.push(args); return createResult ? createResult(args) : { success: true, alert_id: 1000 + created.length }; },
    },
  };
}

describe('alertsFromLevels', () => {
  it('is a dry run by default: ranks the closest levels and creates nothing', async () => {
    const chart = fake();
    const report = await alertsFromLevels({ max_alerts: 3, _deps: chart.deps });
    assert.equal(report.success, true);
    assert.equal(report.applied, false);
    assert.equal(report.symbol, 'CME_MINI:MNQ1!');
    assert.equal(report.levels_found, 5, 'duplicate 101 counted once');
    assert.deepEqual(report.alerts.map((a) => a.price), [101, 95, 110]);
    assert.deepEqual(report.alerts.map((a) => a.side), ['above', 'below', 'above']);
    assert.equal(report.alerts[0].study, 'Levels A');
    assert.equal(report.alerts[0].distance_pct, 1);
    assert.ok(report.alerts.every((a) => a.status === 'planned'));
    assert.match(report.note, /Dry run/);
    assert.equal(chart.created.length, 0);
  });

  it('creates crossing alerts only when apply is true and reports each result', async () => {
    const chart = fake({ createResult: (args) => (args.price === 95 ? { success: false, error: 'rejected' } : { success: true, alert_id: 7 }) });
    const report = await alertsFromLevels({ max_alerts: 3, apply: true, _deps: chart.deps });
    assert.equal(report.applied, true);
    assert.equal(report.created, 2);
    assert.equal(report.failed, 1);
    assert.equal(report.success, false);
    assert.deepEqual(chart.created.map((c) => [c.condition, c.price]), [['crossing', 101], ['crossing', 95], ['crossing', 110]]);
    assert.equal(report.alerts[1].error, 'rejected');
    assert.equal(report.alerts[0].alert_id, 7);
    assert.equal(report.note, undefined);
  });

  it('skips levels that already have an active alert on the same symbol', async () => {
    const existing = [
      { symbol: 'CME_MINI:MNQ1!', active: true, condition: { series: [{ value: 101 }] } },
      { symbol: 'CME_MINI:MNQ1!', active: false, condition: { series: [{ value: 95 }] } },
      { symbol: 'NASDAQ:AAPL', active: true, condition: { series: [{ value: 110 }] } },
    ];
    const chart = fake({ existing });
    const report = await alertsFromLevels({ max_alerts: 3, apply: true, _deps: chart.deps });
    assert.deepEqual(report.alerts.map((a) => a.status), ['already_exists', 'created', 'created']);
    assert.equal(report.skipped_existing, 1);
    assert.deepEqual(chart.created.map((c) => c.price), [95, 110]);
  });

  it('keeps going when the existing alerts cannot be listed, and says so', async () => {
    const report = await alertsFromLevels({ _deps: fake({ listFails: true }).deps });
    assert.equal(report.existing_alerts_checked, false);
    assert.equal(report.planned_count, 5);
  });

  it('filters by study and distance', async () => {
    const chart = fake();
    const byStudy = await alertsFromLevels({ study_filter: 'Levels B', _deps: chart.deps });
    assert.deepEqual(byStudy.alerts.map((a) => a.price), [101, 110]);
    const near = await alertsFromLevels({ within_pct: 6, _deps: chart.deps });
    assert.deepEqual(near.alerts.map((a) => a.price), [101, 95]);
  });

  it('fails with clear messages', async () => {
    const reject = (options, pattern) => assert.rejects(alertsFromLevels(options), pattern);
    const deps = fake().deps;
    await reject({ study_filter: '  ', _deps: deps }, /study_filter must be a non-empty string/);
    await reject({ max_alerts: 0, _deps: deps }, /max_alerts must be an integer between 1 and 20/);
    await reject({ max_alerts: 2.5, _deps: deps }, /max_alerts must be an integer/);
    await reject({ max_alerts: 21, _deps: deps }, /between 1 and 20/);
    await reject({ within_pct: 0, _deps: deps }, /within_pct must be/);
    await reject({ within_pct: 101, _deps: deps }, /within_pct must be/);
    await reject({ apply: 'yes', _deps: deps }, /apply must be true or false/);
    await reject({ _deps: fake({ studies: [] }).deps }, /No horizontal Pine levels found/);
    await reject({ study_filter: 'Nope', _deps: deps }, /No horizontal Pine levels found for "Nope"/);
    await reject({ _deps: { ...deps, getQuote: async () => ({ success: true }) } }, /Could not read the last price/);
  });
});

describe('alerts_from_levels MCP tool and CLI command', () => {
  it('registers the tool, passes options through and reports errors with isError', async () => {
    const tools = new Map();
    let received;
    registerAlertLevelTools({ tool: (name, description, schema, handler) => tools.set(name, { description, schema, handler }) }, {
      run: async (options) => { received = options; if (options.study_filter === 'bad') throw new Error('boom'); return { success: true }; },
    });
    const { handler, description, schema } = tools.get('alerts_from_levels');
    assert.match(description, /Dry run by default/);
    assert.equal(schema.apply.parse('true'), true);
    assert.equal(schema.apply.parse(undefined), undefined);
    assert.throws(() => schema.max_alerts.parse(21));
    assert.throws(() => schema.within_pct.parse(0));
    const ok = await handler({ study_filter: 'x', apply: false });
    assert.deepEqual(received, { study_filter: 'x', apply: false });
    assert.equal(JSON.parse(ok.content[0].text).success, true);
    const failed = await handler({ study_filter: 'bad' });
    assert.equal(failed.isError, true);
    assert.equal(JSON.parse(failed.content[0].text).error, 'boom');
  });

  it('CLI maps flags, defaults to a dry run and rejects bad input with exit code 1', async () => {
    let received;
    const command = createAlertLevelsCommand({ run: async (options) => { received = options; return { success: true }; } });
    await command.handler({}, []);
    assert.deepEqual(received, { study_filter: undefined, max_alerts: undefined, within_pct: undefined, apply: false });
    await command.handler({ study: 'Levels', max: '3', within: '2.5', apply: true }, []);
    assert.deepEqual(received, { study_filter: 'Levels', max_alerts: 3, within_pct: 2.5, apply: true });
    for (const [options, positionals, pattern] of [[{}, ['x'], /Usage: tv alert-levels/], [{ max: 'abc' }, [], /--max must be a number/], [{ within: '' }, [], /--within must be a number/]]) {
      assert.throws(() => command.handler(options, positionals), (error) => pattern.test(error.message) && error.exitCode === 1);
    }
  });
});
