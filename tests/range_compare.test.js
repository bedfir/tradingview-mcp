import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { compareRangeArchives } from '../src/core/range_compare.js';
import { createRangeCompareCommand } from '../src/cli/commands/range_compare.js';
import { registerRangeCompareTools } from '../src/tools/range_compare.js';
import { saveRangeReport, readRangeArchive } from '../src/core/range_store.js';
import { range } from '../src/core/index.js';

function archive(offset = 0) {
  const from = 1000 + offset * 3600, to = from + 1800;
  return { schema_version: 1, kind: 'range_report', archived_at: new Date(Date.UTC(2026, 11, 8, 12, offset)).toISOString(),
    report: { success: true, entity_id: 'drawing-' + offset, tool: 'Rectangle', other_ranges: [],
      symbol: 'DEMO:ES', resolution: '60',
      period: { from, to, from_iso: new Date(from * 1000).toISOString(), to_iso: new Date(to * 1000).toISOString(), calendar_days: 0.02, bars: 2 },
      research_window: { from_date: '1970-01-01', to_date: '1970-01-01' },
      zone: { top: 110, bottom: 100, height: 10 },
      measured: { open: 100, close: 105, high: 109, low: 99, range: 10, change: 5, change_pct: 5,
        direction: 'up', total_volume: 20, avg_volume: 10, closes_inside_zone: 2, closes_above_zone: 0, closes_below_zone: 0 },
      breakout: null, bars_checked_after: 0,
      coverage: { loaded_history_starts: '1970-01-01T00:00:00.000Z', range_starts_before_loaded_history: false, bars_truncated: false },
    } };
}
function shiftEnd(value, seconds) {
  value.report.period.to += seconds;
  value.report.period.to_iso = new Date(value.report.period.to * 1000).toISOString();
}
function breakout(value, direction, close) {
  const time = value.report.period.to + 60;
  value.report.breakout = { direction, time, time_iso: new Date(time * 1000).toISOString(), close, bars_after_range: 1 };
  value.report.bars_checked_after = 10;
}
function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tv-range-compare-'));
  t.after(() => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); rmSync(directory, { recursive: true, force: true }); });
  return directory;
}

describe('offline range archive comparison', () => {
  it('exports the public API and compares recorded metrics without changing inputs', () => {
    assert.equal(range.compareRangeArchives, compareRangeArchives);
    const before = archive(), after = archive(1);
    after.report.zone = { top: 120, bottom: 100, height: 20 };
    after.report.measured.high = 125;
    after.report.measured.low = 95;
    after.report.measured.range = 30;
    after.report.measured.close = 106;
    after.report.measured.change = 6;
    after.report.measured.avg_volume = 20;
    after.report.measured.closes_inside_zone = 3;
    after.report.measured.change_pct = 6;
    after.report.measured.total_volume = 60;
    after.report.period.bars = 3;
    shiftEnd(after, 1800);
    const original = JSON.stringify({ before, after });
    const result = compareRangeArchives({ before, after });
    assert.equal(result.partial, false);
    assert.equal(result.metrics.zone.top.change, 10);
    assert.equal(result.metrics.zone.height.change, 10);
    assert.equal(result.metrics.measured.high.change, 16);
    assert.equal(result.metrics.measured.total_volume.change, 40);
    assert.equal(result.metrics.change_pct_points.change, 1, 'percentage changes are compared in percentage points');
    assert.equal(result.metrics.bars.change, 1);
    assert.equal(result.metrics.duration_seconds.change, 1800);
    assert.equal(result.comparability.same_bar_count, false);
    assert.equal(result.comparability.same_duration, false);
    assert.equal(result.comparability.overlap_seconds, 0);
    assert.equal(result.before.entity_id, 'drawing-0');
    assert.equal(JSON.stringify({ before, after }), original);
  });

  it('preserves explicit input direction and discloses reversed or overlapping periods', () => {
    const before = archive(1), after = archive(0);
    before.archived_at = archive(0).archived_at;
    after.archived_at = archive(1).archived_at;
    after.report.zone.top = 115;
    const reversed = compareRangeArchives({ before, after });
    assert.equal(reversed.comparability.starts_in_chronological_order, false);
    assert.equal(reversed.metrics.zone.top.change, 5);
    assert.equal(reversed.after.archived_at, after.archived_at);
    const same = compareRangeArchives({ before: after, after });
    assert.equal(same.comparability.same_period, true);
    assert.equal(same.metrics.zone.top.change, 0);
    assert.equal(same.metrics.zone.top.available, true);
    const overlap = archive();
    overlap.report.period.from += 600;
    overlap.report.period.from_iso = new Date(overlap.report.period.from * 1000).toISOString();
    shiftEnd(overlap, 600);
    assert.equal(compareRangeArchives({ before: archive(), after: overlap }).comparability.overlap_seconds, 1200);
  });

  it('refuses different symbols/resolutions and labels invalid archive sides', () => {
    const different = archive(1);
    different.report.symbol = 'DEMO:NQ';
    assert.throws(() => compareRangeArchives({ before: archive(), after: different }), /different symbol/);
    different.report.symbol = 'DEMO:ES'; different.report.resolution = 'D';
    assert.throws(() => compareRangeArchives({ before: archive(), after: different }), /different resolution/);
    for (const invalid of [{}, { ...archive(), kind: 'snapshot' }, { ...archive(), schema_version: 2 }, { ...archive(), archived_at: 'yesterday' }]) {
      assert.throws(() => compareRangeArchives({ before: invalid, after: archive() }), /^Error: before:/);
      assert.throws(() => compareRangeArchives({ before: archive(), after: invalid }), /^Error: after:/);
    }
    const malformed = archive(); malformed.report.measured.high = Infinity;
    assert.throws(() => compareRangeArchives({ before: malformed, after: archive() }), /measured statistics/);
  });

  it('keeps coverage gaps and missing-history metadata explicit', () => {
    const before = archive(), after = archive(1);
    before.report.coverage.range_starts_before_loaded_history = true;
    before.report.coverage.bars_truncated = true;
    after.report.coverage.loaded_history_starts = null;
    const result = compareRangeArchives({ before, after });
    assert.equal(result.partial, true);
    assert.equal(result.gaps.length, 3);
    assert.deepEqual(result.gaps.map(gap => gap.side), ['before', 'before', 'after']);
    assert.equal(result.before.coverage.bars_truncated, true);
    assert.equal(result.metrics.measured.close.available, true);
    before.report.tool = { unvalidated: true }; before.report.other_ranges = { unvalidated: true };
    assert.equal(compareRangeArchives({ before, after }).metrics.measured.close.change, 0);
  });

  it('distinguishes unobserved breakout from a direction change and records checked bars', () => {
    const before = archive(), after = archive(1);
    let result = compareRangeArchives({ before, after });
    assert.equal(result.partial, false);
    assert.equal(result.breakout.comparison_available, false);
    assert.equal(result.breakout.direction_changed, null);
    assert.match(result.breakout.before.unavailable_reason, /No post-range bars/);
    before.report.bars_checked_after = 5;
    result = compareRangeArchives({ before, after });
    assert.match(result.breakout.before.unavailable_reason, /checked bars/);
    breakout(before, 'above', 112); breakout(after, 'below', 98);
    result = compareRangeArchives({ before, after });
    assert.equal(result.breakout.comparison_available, true);
    assert.equal(result.breakout.direction_changed, true);
    assert.equal(result.breakout.before.bars_checked_after, 10);
    assert.equal(result.breakout.after.details.close, 98);
  });

  it('explains unavailable percentages and bounds arithmetic and serialized input', () => {
    const before = archive(), after = archive(1);
    before.report.measured.change_pct = null;
    const result = compareRangeArchives({ before, after });
    assert.equal(result.partial, false);
    assert.equal(result.metrics.change_pct_points.change, null);
    assert.equal(result.metrics.change_pct_points.available, false);
    assert.match(result.metrics.change_pct_points.unavailable_reason, /recorded percentage/);
    before.report.measured.total_volume = 0;
    after.report.measured.total_volume = 1234567890123;
    assert.equal(compareRangeArchives({ before, after }).metrics.measured.total_volume.change, 1234567890123);
    assert.equal(compareRangeArchives({ before: after, after: before }).metrics.measured.total_volume.change, -1234567890123);
    before.report.measured.close = 0.1; after.report.measured.close = 0.3;
    assert.equal(compareRangeArchives({ before, after }).metrics.measured.close.change, 0.2);
    before.report.zone = { top: -Number.MAX_VALUE, bottom: -Number.MAX_VALUE, height: 0 };
    after.report.zone = { top: Number.MAX_VALUE, bottom: 0, height: Number.MAX_VALUE };
    const overflow = compareRangeArchives({ before, after });
    assert.equal(overflow.partial, true);
    assert.equal(overflow.metrics.zone.top.change, null);
    assert.equal(overflow.metrics.zone.top.available, false);
    assert.ok(overflow.gaps.some(gap => gap.field === 'zone.top'));
    assert.ok(!JSON.stringify(overflow).includes('Infinity'));
    const large = archive(); large.extra = 'x'.repeat(10 * 1024 * 1024);
    assert.throws(() => compareRangeArchives({ before: large, after: archive() }), /10 MiB/);
    const cyclic = archive(); cyclic.extra = cyclic;
    assert.throws(() => compareRangeArchives({ before: cyclic, after: archive() }), /JSON serializable/);
  });

  it('preflights file counts, options and combined sizes before reading', () => {
    let calls = 0;
    const command = createRangeCompareCommand({
      read: () => { calls++; return archive(); }, compare: () => { calls++; },
      stat: () => ({ isFile: () => true, size: 6 * 1024 * 1024 }),
    });
    for (const [options, files] of [[{}, []], [{}, ['one']], [{}, ['a', 'b', 'c']], [{ bad: true }, ['a', 'b']], [{}, ['a', 'b']]]) {
      assert.throws(() => command.handler(options, files), error => error.exitCode === 1);
      assert.equal(calls, 0);
    }
  });

  it('compares saved UTF-8/UTF-16 files through the real CLI without changing files', t => {
    const directory = folder(t), first = join(directory, "before range's.json"), second = join(directory, 'after range.json');
    saveRangeReport({ report: archive().report, output: first, _deps: { now: () => new Date(archive().archived_at) } });
    writeFileSync(second, '\uFEFF' + JSON.stringify(archive(1)), 'utf16le');
    assert.equal(readRangeArchive(first).kind, 'range_report');
    const names = readdirSync(directory), original = names.map(name => readFileSync(join(directory, name)));
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const run = args => spawnSync(process.execPath, [cli, 'range-compare', ...args], { encoding: 'utf8', timeout: 15000 });
    const ok = run([first, second]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).metrics.zone.top.change, 0);
    assert.equal(run([first, first]).status, 0);
    for (const args of [[], [first], ['--unknown', first, second], [directory, second], [first, join(directory, 'missing.json')]]) {
      const bad = run(args);
      assert.equal(bad.status, 1, bad.stderr);
      assert.equal(JSON.parse(bad.stderr).success, false);
    }
    const invalid = join(directory, 'cdp-connection.json');
    writeFileSync(invalid, '{}');
    const error = run([first, invalid]);
    assert.equal(error.status, 1);
    assert.ok(JSON.parse(error.stderr).error.includes(invalid));
    assert.match(JSON.parse(error.stderr).error, /after/);
    assert.match(run(['--help']).stdout, /offline/);
    names.forEach((name, i) => assert.deepEqual(readFileSync(join(directory, name)), original[i]));
    assert.deepEqual(readdirSync(directory).sort(), [...names, 'cdp-connection.json'].sort());
  });

  it('exposes and validates the tool over the actual in-memory MCP protocol', async t => {
    const server = new McpServer({ name: 'range-compare-test', version: '1.0.0' });
    const client = new Client({ name: 'range-compare-client', version: '1.0.0' });
    t.after(async () => { await client.close(); await server.close(); });
    registerRangeCompareTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport); await client.connect(clientTransport);
    const listing = await client.listTools();
    assert.ok(listing.tools.some(tool => tool.name === 'range_archive_compare'));
    const ok = await client.callTool({ name: 'range_archive_compare', arguments: { before: archive(), after: archive(1) } });
    assert.notEqual(ok.isError, true);
    assert.equal(JSON.parse(ok.content[0].text).metrics.zone.top.change, 0);
    const bad = await client.callTool({ name: 'range_archive_compare', arguments: { before: {}, after: archive() } });
    assert.equal(bad.isError, true);
    assert.match(JSON.parse(bad.content[0].text).error, /^before:/);
    assert.equal((await client.callTool({ name: 'range_archive_compare', arguments: { before: 'file.json', after: archive() } })).isError, true);
  });
});
