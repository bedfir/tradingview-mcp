import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { reviewSnapshots, MAX_REVIEW_BYTES } from '../src/core/snapshot_review.js';
import { createSnapshotReviewCommand } from '../src/cli/commands/snapshot_review.js';
import { registerSnapshotReviewTools } from '../src/tools/snapshot_review.js';
import { snapshot } from '../src/core/index.js';

function capture(symbol = 'DEMO:ES', minute = 0, price = 100, overrides = {}) {
  return {
    success: true, schema_version: 1, partial: false,
    captured_at: new Date(Date.UTC(2026, 11, 8, 12, minute)).toISOString(),
    target: { id: 'synthetic-target' },
    chart: { success: true, symbol, resolution: '60', chartType: 1, studies: [] },
    quote: { success: true, symbol, last: price },
    ohlcv: null, indicators: null, errors: {},
    ...overrides,
  };
}

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tv-snapshot-review-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

describe('offline multi-symbol snapshot review', () => {
  it('exports the public API and reviews unsorted captures without changing input', () => {
    assert.equal(snapshot.reviewSnapshots, reviewSnapshots);
    const reports = [capture('DEMO:NQ', 2, 180), capture('DEMO:ES', 2, 110),
      capture('DEMO:ES', 0, 100), capture('DEMO:NQ', 0, 200), capture('DEMO:ES', 1, 120)];
    const original = JSON.stringify(reports);
    const result = reviewSnapshots({ reports });
    assert.equal(result.partial, false);
    assert.equal(result.snapshot_count, 5);
    assert.equal(result.group_count, 2);
    assert.equal(result.comparison_count, 2);
    assert.equal(result.uncompared_count, 0);
    assert.deepEqual(result.groups.map(group => group.symbol), ['DEMO:ES', 'DEMO:NQ']);
    assert.deepEqual(result.groups[0].quote, { first: 100, last: 110, min: 100, max: 120, net_change: 10, change_pct: 10, change_pct_unavailable_reason: null });
    assert.equal(result.groups[1].quote.change_pct, -10);
    assert.equal(result.groups[0].coverage.full_window, true);
    assert.deepEqual(result.groups[0].points.map(point => point.last), [100, 120, 110]);
    assert.equal(JSON.stringify(reports), original);
    assert.deepEqual(reviewSnapshots({ reports: [...reports].reverse() }), result);
  });

  it('keeps timeframes, chart types, symbols and contract names separate', () => {
    const first = capture('DEMO:ES');
    const daily = capture('DEMO:ES', 0, 110, { chart: { ...first.chart, resolution: 'D' } });
    const line = capture('DEMO:ES', 0, 110, { chart: { ...first.chart, chartType: 2 } });
    const result = reviewSnapshots({ reports: [first, daily, line, capture('DEMO:MES'), capture('DEMO:ESZ')] });
    assert.equal(result.group_count, 5);
    assert.equal(result.comparison_count, 0);
    assert.ok(result.groups.every(group => group.quote.net_change === null && !group.partial));
    const a = capture('A|B', 0, 100);
    a.chart.resolution = 'C';
    const b = capture('A', 0, 100);
    b.chart.resolution = 'B|C';
    assert.equal(reviewSnapshots({ reports: [a, b] }).group_count, 2);
  });

  it('reports the available quote window and preserves missing endpoint and internal gaps', () => {
    const absent = minute => capture('DEMO:ES', minute, 0, { partial: true, quote: null, errors: { quote: 'Synthetic quote unavailable' } });
    const result = reviewSnapshots({ reports: [absent(0), capture('DEMO:ES', 1, 100), absent(2),
      capture('DEMO:ES', 3, 110), absent(4)] });
    const group = result.groups[0];
    assert.equal(result.partial, true);
    assert.equal(group.quote.change_pct, 10);
    assert.equal(group.coverage.quote_samples, 2);
    assert.equal(group.coverage.missing_quotes, 3);
    assert.equal(group.coverage.first_quote_at, capture('DEMO:ES', 1).captured_at);
    assert.equal(group.coverage.last_quote_at, capture('DEMO:ES', 3).captured_at);
    assert.equal(group.coverage.full_window, false);
    assert.equal(group.points[0].last, null);
    assert.equal(group.gaps.length, 3);
    assert.ok(group.gaps.every(gap => gap.reason === 'Synthetic quote unavailable'));
  });

  it('keeps single quotes and groups without quotes explicit', () => {
    const one = reviewSnapshots({ reports: [capture()] });
    assert.equal(one.partial, false);
    assert.equal(one.groups[0].coverage.quote_samples, 1);
    assert.equal(one.groups[0].comparison_available, false);
    assert.equal(one.groups[0].quote.net_change, null);
    assert.equal(one.groups[0].quote.change_pct, null);
    const none = reviewSnapshots({ reports: [capture('DEMO:ES', 0, 0, { quote: null, partial: true })] });
    assert.equal(none.uncompared_count, 1);
    assert.equal(none.groups[0].quote.first, null);
    assert.equal(none.groups[0].quote.min, null);
    assert.equal(none.groups[0].coverage.full_window, false);
    assert.equal(none.groups[0].gaps.length, 1);
  });

  it('uses quote fallback and parses strings and negative prices without nonfinite output', () => {
    const first = capture('DEMO:ES', 0, '\u221210');
    const last = capture('DEMO:ES', 1);
    last.quote = { success: true, symbol: 'DEMO:ES', close: '-5' };
    const result = reviewSnapshots({ reports: [last, first] });
    assert.equal(result.groups[0].quote.change_pct, 50);
    const zero = reviewSnapshots({ reports: [capture('DEMO:ES', 0, 0), capture('DEMO:ES', 1, 5)] });
    assert.equal(zero.groups[0].quote.net_change, 5);
    assert.equal(zero.groups[0].quote.change_pct, null);
    assert.equal(zero.partial, false);
    assert.equal(zero.groups[0].quote.change_pct_unavailable_reason, 'First available quote is zero');
    assert.equal(reviewSnapshots({ reports: [capture()] }).groups[0].quote.change_pct_unavailable_reason, 'At least two quote samples are required');
    const overflow = reviewSnapshots({ reports: [capture('DEMO:ES', 0, -Number.MAX_VALUE), capture('DEMO:ES', 1, Number.MAX_VALUE)] });
    assert.equal(overflow.comparison_count, 0);
    assert.equal(overflow.groups[0].quote.net_change, null);
    assert.equal(overflow.groups[0].gaps[0].section, 'quote_change');
    assert.ok(!JSON.stringify(overflow).includes('Infinity'));
  });

  it('accepts 100 snapshots but rejects malformed input, unknown chart contexts and duplicate group timestamps', () => {
    assert.equal(reviewSnapshots({ reports: Array.from({ length: 100 }, (_, i) => capture('DEMO:ES', i, i)) }).snapshot_count, 100);
    for (const reports of [undefined, [], Array(101).fill(capture())]) {
      assert.throws(() => reviewSnapshots({ reports }), /between 1 and 100/);
    }
    const invalid = [
      {}, capture('DEMO:ES', 0, Infinity),
      capture('DEMO:ES', 0, 1, { captured_at: 'yesterday' }),
      capture('DEMO:ES', 0, 1, { schema_version: 2 }),
      capture('DEMO:ES', 0, 1, { quote: { success: true, symbol: 'OTHER', last: 1 } }),
      capture('DEMO:ES', 0, 1, { chart: { symbol: 'DEMO:ES', resolution: '60', chartType: '1' } }),
      capture('DEMO:ES', 0, 1, { chart: { symbol: 'DEMO:ES', resolution: '60' } }),
    ];
    for (const bad of invalid) assert.throws(() => reviewSnapshots({ reports: [bad] }));
    assert.throws(() => reviewSnapshots({ reports: [capture(), capture()] }), /Duplicate captured_at.*DEMO:ES/);
    assert.equal(reviewSnapshots({ reports: [capture(), capture('DEMO:NQ')] }).group_count, 2);
  });


  it('identifies original report indices in validation and duplicate errors', () => {
    const reports = [capture('DEMO:ES', 1, 100), capture('DEMO:NQ', 0, 200), capture('DEMO:ES', 1, 105)];
    assert.throws(() => reviewSnapshots({ reports }), error => {
      assert.match(error.message, /reports\[0\].*reports\[2\]/);
      assert.deepEqual(error.reportIndices, [0, 2]);
      return true;
    });
    assert.throws(() => reviewSnapshots({ reports: [capture(), {}] }), error => {
      assert.match(error.message, /reports\[1\]/);
      assert.deepEqual(error.reportIndices, [1]);
      return true;
    });
  });

  it('bounds total payload size and rejects non-JSON inputs', () => {
    const large = capture();
    large.extra = 'x'.repeat(MAX_REVIEW_BYTES);
    assert.throws(() => reviewSnapshots({ reports: [large] }), /10 MiB/);
    const cyclic = capture();
    cyclic.extra = cyclic;
    assert.throws(() => reviewSnapshots({ reports: [cyclic] }), /JSON serializable/);
  });

  it('validates CLI counts and aggregate file sizes before reading files or invoking review', () => {
    let calls = 0;
    const command = createSnapshotReviewCommand({
      read: () => { calls++; return capture(); },
      review: () => { calls++; return {}; },
      stat: () => ({ isFile: () => true, size: MAX_REVIEW_BYTES / 2 + 1 }),
    });
    for (const [options, files] of [[{}, []], [{ unknown: true }, ['a']], [{}, Array(101).fill('a')], [{}, ['a', 'b']]]) {
      assert.throws(() => command.handler(options, files), error => error.exitCode === 1);
      assert.equal(calls, 0);
    }
    const folder = createSnapshotReviewCommand({ stat: () => ({ isFile: () => false }), read: () => { calls++; } });
    assert.throws(() => folder.handler({}, ['folder']), /regular file/);
    assert.equal(calls, 0);
  });

  it('reads UTF-8/UTF-16 saved files through the real CLI and reports invalid files offline', t => {
    const directory = temporary(t);
    const a = join(directory, "first capture's.json");
    const b = join(directory, 'next capture.json');
    const c = join(directory, 'second symbol.json');
    const invalid = join(directory, 'cdp-connection.json');
    const duplicate = join(directory, 'duplicate capture.json');
    const invalidSchema = join(directory, 'bad schema.json');
    writeFileSync(a, '\uFEFF' + JSON.stringify(capture()), 'utf8');
    writeFileSync(b, '\uFEFF' + JSON.stringify(capture('DEMO:ES', 1, 105)), 'utf16le');
    writeFileSync(c, JSON.stringify(capture('DEMO:NQ', 0, 200)));
    writeFileSync(invalid, '{');
    writeFileSync(duplicate, JSON.stringify(capture()));
    writeFileSync(invalidSchema, '{}');
    const names = readdirSync(directory);
    const original = names.map(name => readFileSync(join(directory, name)));
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const run = args => spawnSync(process.execPath, [cli, 'snapshot-review', ...args], { encoding: 'utf8', timeout: 15000 });
    const result = run([c, b, a]);
    assert.equal(result.status, 0, result.stderr);
    const review = JSON.parse(result.stdout);
    assert.equal(review.group_count, 2);
    assert.equal(review.comparison_count, 1);
    assert.equal(review.groups[0].quote.net_change, 5);
    for (const args of [[], ['--unknown', a], [invalid], [directory], [join(directory, 'missing.json')], [a, a]]) {
      const bad = run(args);
      assert.equal(bad.status, 1, bad.stderr);
      assert.equal(JSON.parse(bad.stderr).success, false);
    }
    const duplicateError = run([a, duplicate]);
    assert.equal(duplicateError.status, 1);
    assert.ok(JSON.parse(duplicateError.stderr).error.includes(a));
    assert.ok(JSON.parse(duplicateError.stderr).error.includes(duplicate));
    const schemaError = run([c, invalidSchema]);
    assert.equal(schemaError.status, 1);
    assert.ok(JSON.parse(schemaError.stderr).error.includes(invalidSchema));
    assert.match(JSON.parse(schemaError.stderr).error, /reports\[1\]/);
    assert.match(run(['--help']).stdout, /offline/);
    assert.deepEqual(readdirSync(directory), names);
    names.forEach((name, i) => assert.deepEqual(readFileSync(join(directory, name)), original[i]));
  });

  it('exposes the actual MCP protocol, enforces schema bounds and returns JSON core errors', async t => {
    const server = new McpServer({ name: 'review-test', version: '1.0.0' });
    const client = new Client({ name: 'review-client', version: '1.0.0' });
    t.after(async () => { await client.close(); await server.close(); });
    registerSnapshotReviewTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const listing = await client.listTools();
    const tool = listing.tools.find(tool => tool.name === 'chart_snapshot_review');
    assert.ok(tool);
    assert.equal(tool.inputSchema.properties.reports.minItems, 1);
    assert.equal(tool.inputSchema.properties.reports.maxItems, 100);
    const response = await client.callTool({ name: tool.name, arguments: { reports: [capture(), capture('DEMO:ES', 1, 110)] } });
    assert.notEqual(response.isError, true);
    assert.equal(JSON.parse(response.content[0].text).groups[0].quote.change_pct, 10);
    for (const reports of [[], Array(101).fill(capture()), ['bad']]) {
      assert.equal((await client.callTool({ name: tool.name, arguments: { reports } })).isError, true);
    }
    const bad = await client.callTool({ name: tool.name, arguments: { reports: [capture(), capture()] } });
    assert.equal(bad.isError, true);
    assert.match(JSON.parse(bad.content[0].text).error, /Duplicate captured_at/);
  });
});
