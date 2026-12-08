import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSessionReport, saveSessionReport, md } from '../src/core/session_report.js';
import { createSessionReportCommand } from '../src/cli/commands/session_report.js';
import { sessionReport } from '../src/core/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GENERATED = '2026-12-08T15:00:00.000Z';

function capture(symbol = 'DEMO:ES', minute = 0, price = 100, overrides = {}) {
  return {
    success: true, schema_version: 1, partial: false,
    captured_at: new Date(Date.UTC(2026, 11, 8, 12, minute)).toISOString(),
    target: { id: 't' }, chart: { success: true, symbol, resolution: '60', chartType: 1, studies: [] },
    quote: { success: true, symbol, last: price }, ohlcv: null, indicators: null, errors: {}, ...overrides,
  };
}
function archive(symbol = 'DEMO:ES', overrides = {}) {
  const from = Date.UTC(2026, 11, 8, 9) / 1000, to = Date.UTC(2026, 11, 8, 11) / 1000;
  return {
    schema_version: 1, kind: 'range_report', archived_at: '2026-12-08T13:00:00.000Z',
    report: {
      success: true, entity_id: 'r1', symbol, resolution: '60',
      period: { from, to, from_iso: new Date(from * 1000).toISOString(), to_iso: new Date(to * 1000).toISOString(), calendar_days: 0.08, bars: 3 },
      research_window: { from_date: '2026-12-08', to_date: '2026-12-08' },
      zone: { top: 110, bottom: 100, height: 10 },
      measured: { open: 101, close: 108, high: 111, low: 99, range: 12, change: 7, change_pct: 6.93, direction: 'up',
        total_volume: 300, avg_volume: 100, closes_inside_zone: 2, closes_above_zone: 1, closes_below_zone: 0 },
      breakout: null, bars_checked_after: 0,
      coverage: { loaded_history_starts: '2026-12-01T00:00:00.000Z', range_starts_before_loaded_history: false, bars_truncated: false },
      ...overrides,
    },
  };
}
const inputs = () => [
  { name: 'a.json', value: capture('DEMO:ES', 0, 100) }, { name: 'b.json', value: capture('DEMO:ES', 5, 110) },
  { name: 'r.json', value: archive('DEMO:ES') }, { name: 'n.json', value: capture('DEMO:NQ', 0, 200) },
];

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tv-session-report-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

describe('offline Markdown session report', () => {
  it('exports the API and builds deterministic sections, ranges and limits', () => {
    assert.equal(sessionReport.buildSessionReport, buildSessionReport);
    const options = { inputs: inputs(), generated_at: GENERATED };
    const first = buildSessionReport(options);
    assert.equal(first.markdown, buildSessionReport(options).markdown);
    assert.equal(first.snapshot_count, 3);
    assert.equal(first.range_archive_count, 1);
    assert.equal(first.section_count, 2);
    assert.match(first.markdown, /^# Trading session report/);
    assert.match(first.markdown, /Files:\n\n- a\.json/);
    assert.match(first.markdown, /Generated at 2026-12-08T15:00:00.000Z/);
    assert.match(first.markdown, /Net change: 10 \(10%\)/);
    assert.match(first.markdown, /\| 2026-12-08T09:00:00.000Z to 2026-12-08T11:00:00.000Z \| 100 \| 110 \| 99 \| 111 \| 12 \| 7 \(6.93%\) \| 2 \/ 1 \/ 0 \|/);
    assert.match(first.markdown, /no bars after the range were checked/);
    assert.match(first.markdown, /DEMO:NQ[\s\S]*fewer than two quote samples/);
    assert.match(first.markdown, /Net change: unavailable \(unavailable\)/);
    assert.ok(first.markdown.indexOf('DEMO:ES') < first.markdown.indexOf('DEMO:NQ'));
    assert.doesNotMatch(first.markdown, /caused by/);
    assert.equal(buildSessionReport({ inputs: inputs() }).markdown.includes('Generated at'), false);
  });

  it('prints the latest OHLCV summary of a group and escapes it', () => {
    const ohlcv = (close, pctText) => ({ success: true, bar_count: 20, open: 7580.75, close, high: 7674.5, low: 6898, range: 776.5, change: -339.25, change_pct: pctText, avg_volume: 1612240 });
    const out = buildSessionReport({ inputs: [
      { name: 'old.json', value: capture('DEMO:ES', 0, 100, { ohlcv: ohlcv(1, '-1%') }) },
      { name: 'new.json', value: capture('DEMO:ES', 5, 110, { ohlcv: ohlcv(7241.5, '-4.48%') }) },
    ] }).markdown;
    assert.match(out, /OHLCV summary \(20 bars, capture 2026-12-08T12:05:00.000Z\): open 7580.75, close 7241.5, high 7674.5, low 6898, change -339.25 \(-4.48%\)/);
    assert.ok(!out.includes('close 1,'));
    assert.ok(!buildSessionReport({ inputs: [{ name: 'n.json', value: capture('DEMO:NQ', 0, 5) }] }).markdown.includes('OHLCV summary'));
  });

  it('escapes Markdown from file-controlled text and rejects bad inputs', () => {
    assert.equal(md('a|b\n*c*[x](y)<z>'), 'a\\|b \\*c\\*\\[x\\]\\(y\\)\\<z\\>');
    const hostile = capture('A|B\n# X', 0, 1);
    const out = buildSessionReport({ inputs: [{ name: '*bad*.json', value: hostile }], title: '<script>' }).markdown;
    assert.match(out, /^# \\<script\\>/);
    assert.match(out, /## A\\\|B \\# X/);
    assert.ok(!out.includes('\n# X'));
    assert.throws(() => buildSessionReport({ inputs: [] }), /between 1 and 100/);
    assert.throws(() => buildSessionReport({ inputs: [{ name: 'x.json', value: { hello: 1 } }] }), /x\.json: not a snapshot/);
    const bad = archive(); bad.report.zone.top = 1;
    assert.throws(() => buildSessionReport({ inputs: [{ name: 'bad.json', value: bad }] }), /bad\.json: Range report has invalid/);
    assert.throws(() => buildSessionReport({ inputs: inputs(), generated_at: 'yesterday' }), /generated_at/);
    assert.throws(() => buildSessionReport({ inputs: [{ name: 'd1.json', value: capture() }, { name: 'd2.json', value: capture() }] }),
      /Duplicate captured_at.*d1\.json, d2\.json/);
  });

  it('reports coverage gaps from range archives', () => {
    const gapped = archive('DEMO:ES', { bars_checked_after: 4,
      breakout: { direction: 'above', time: 1796727600, time_iso: '2026-12-08T11:00:00.000Z', close: 112, bars_after_range: 1 },
      coverage: { loaded_history_starts: null, range_starts_before_loaded_history: true, bars_truncated: true } });
    const out = buildSessionReport({ inputs: [{ name: 'g.json', value: gapped }] }).markdown;
    assert.match(out, /first close outside the zone after the range: above/);
    assert.match(out, /starts before the loaded history/);
    assert.match(out, /truncated/);
    assert.match(out, /start is unknown/);
  });

  it('writes without overwriting and the command reports a summary', t => {
    const dir = temporary(t);
    const out = join(dir, 'report.md');
    const { markdown } = buildSessionReport({ inputs: inputs() });
    const saved = saveSessionReport({ markdown, output: out });
    assert.equal(readFileSync(out, 'utf8'), markdown);
    assert.equal(saved.bytes, Buffer.byteLength(markdown));
    assert.throws(() => saveSessionReport({ markdown, output: out }), /already exists/);
    assert.equal(readFileSync(out, 'utf8'), markdown);

    const second = join(dir, 'cli.md');
    const files = { 'a.json': capture('DEMO:ES', 0, 100), 'r.json': archive('DEMO:ES') };
    const command = createSessionReportCommand({ read: p => files[basename(p)], stat: () => ({ isFile: () => true, size: 10 }) });
    const result = command.handler({ output: second, 'generated-at': GENERATED }, [join(dir, 'a.json'), join(dir, 'r.json')]);
    assert.equal(result.success, true);
    assert.equal(result.markdown, undefined);
    assert.equal(result.saved_to, resolve(second));
    assert.ok(existsSync(second));
    for (const [options, args, pattern] of [
      [{}, ['a.json'], /Usage/], [{ output: join(dir, 'x.md') }, [], /Usage/],
      [{ output: join(dir, 'x.md'), extra: true }, ['a.json'], /Unknown/], [{ output: second }, ['a.json'], /already exists/],
    ]) {
      assert.throws(() => command.handler(options, args), error => pattern.test(error.message) && error.exitCode === 1);
    }
  });

  it('runs end to end through the tv CLI', t => {
    const dir = temporary(t);
    writeFileSync(join(dir, 's.json'), JSON.stringify(capture('DEMO:ES', 0, 100)));
    writeFileSync(join(dir, 'r.json'), JSON.stringify(archive('DEMO:ES')));
    const out = join(dir, 'session.md');
    const run = spawnSync(process.execPath, [join(root, 'src/cli/index.js'), 'session-report', '--output', out, '--title', 'My day',
      join(dir, 's.json'), join(dir, 'r.json')], { encoding: 'utf8', cwd: dir });
    assert.equal(run.status, 0, run.stderr);
    assert.match(readFileSync(out, 'utf8'), /^# My day/);
    assert.equal(JSON.parse(run.stdout).range_archive_count, 1);
    const again = spawnSync(process.execPath, [join(root, 'src/cli/index.js'), 'session-report', '--output', out, join(dir, 's.json')], { encoding: 'utf8', cwd: dir });
    assert.equal(again.status, 1);
    const unknown = spawnSync(process.execPath, [join(root, 'src/cli/index.js'), 'session-report', '--output', join(dir, 'u.md'), join(dir, 'missing.json')], { encoding: 'utf8', cwd: dir });
    assert.equal(unknown.status, 1);
    assert.ok(!existsSync(join(dir, 'u.md')));
  });
});
