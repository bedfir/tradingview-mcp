import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { saveRangeReport, readRangeArchive, prepareRangeOutput } from '../src/core/range_store.js';
import { createRangeCommand } from '../src/cli/commands/range.js';
import { range } from '../src/core/index.js';

const stamp = '2026-12-08T12:00:00.000Z';
const deps = { now: () => new Date(stamp) };
function report() {
  return {
    success: true, entity_id: 'drawing-1', tool: 'Date and Price Range', other_ranges: [],
    symbol: 'DEMO:ES', resolution: '60',
    period: { from: 1000, to: 1060, from_iso: '1970-01-01T00:16:40.000Z', to_iso: '1970-01-01T00:17:40.000Z', calendar_days: 0, bars: 2 },
    research_window: { from_date: '1970-01-01', to_date: '1970-01-01' },
    zone: { top: 110, bottom: 100, height: 10 },
    measured: { open: 100, close: 105, high: 108, low: 99, range: 9, change: 5, change_pct: 5, direction: 'up',
      total_volume: 20, avg_volume: 10, closes_inside_zone: 2, closes_above_zone: 0, closes_below_zone: 0 },
    breakout: null, bars_checked_after: 0,
    coverage: { loaded_history_starts: null, range_starts_before_loaded_history: true, bars_truncated: true },
  };
}
function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tv-range-archive-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}
function archive(value = report()) {
  return { schema_version: 1, kind: 'range_report', archived_at: stamp, report: value };
}

describe('range-report archives', () => {
  it('exports explicit APIs and saves a versioned UTF-8 envelope without changing the report', t => {
    assert.equal(range.saveRangeReport, saveRangeReport);
    assert.equal(range.readRangeArchive, readRangeArchive);
    const directory = folder(t), output = join(directory, "range's report.json");
    const original = report(), before = JSON.stringify(original);
    const result = saveRangeReport({ report: original, output, _deps: deps });
    assert.equal(result.archived_at, stamp);
    assert.equal(result.path, output);
    assert.equal(result.bytes, readFileSync(output).length);
    assert.equal(readFileSync(output, 'utf8').endsWith('\n'), true);
    assert.deepEqual(readRangeArchive(output), archive(original));
    assert.deepEqual(readdirSync(directory), ["range's report.json"]);
    assert.equal(JSON.stringify(original), before);
  });

  it('rejects invalid reports, dates and paths without creating files', t => {
    const directory = folder(t);
    const output = join(directory, 'range.json');
    for (const invalid of [{}, { ...report(), symbol: null }, { ...report(), success: false },
      { ...report(), period: { ...report().period, to: 900 } },
      { ...report(), zone: { top: 90, bottom: 100, height: 10 } },
      { ...report(), measured: { ...report().measured, close: Infinity } },
      { ...report(), coverage: {} }, { ...report(), breakout: {} }]) {
      assert.throws(() => saveRangeReport({ report: invalid, output, _deps: deps }));
    }
    assert.throws(() => saveRangeReport({ report: report(), output, _deps: { now: () => new Date(NaN) } }));
    for (const invalid of ['', true, null]) assert.throws(() => prepareRangeOutput(invalid), /nonempty/);
    assert.throws(() => prepareRangeOutput(directory), /already exists/);
    assert.throws(() => prepareRangeOutput(join(directory, 'missing', 'range.json')), /ENOENT/);
    assert.deepEqual(readdirSync(directory), []);
  });

  it('enforces the size limit and preserves existing and competing destinations', t => {
    const directory = folder(t), output = join(directory, 'range.json');
    assert.throws(() => saveRangeReport({ report: { ...report(), extra: 'x'.repeat(10 * 1024 * 1024) }, output, _deps: deps }), /10 MiB/);
    assert.deepEqual(readdirSync(directory), []);
    writeFileSync(output, 'keep');
    assert.throws(() => saveRangeReport({ report: report(), output, _deps: deps }), /already exists/);
    assert.equal(readFileSync(output, 'utf8'), 'keep');
    const racing = join(directory, 'racing.json');
    assert.throws(() => saveRangeReport({ report: report(), output: racing, _deps: { ...deps, linkSync: () => {
      writeFileSync(racing, 'competing', { flag: 'wx' });
      throw Object.assign(new Error('Destination exists'), { code: 'EEXIST' });
    } } }), error => error.code === 'EEXIST');
    assert.equal(readFileSync(racing, 'utf8'), 'competing');
    assert.deepEqual(readdirSync(directory).sort(), ['racing.json', 'range.json']);
  });

  it('cleans failed publication and preserves cleanup warnings and error codes', t => {
    const directory = folder(t), output = join(directory, 'range.json');
    assert.throws(() => saveRangeReport({ report: report(), output, _deps: { ...deps,
      linkSync: () => { throw Object.assign(new Error('Links unsupported'), { code: 'ENOTSUP' }); },
    } }), error => error.code === 'ENOTSUP');
    assert.equal(existsSync(output), false);
    assert.deepEqual(readdirSync(directory), []);
    const saved = saveRangeReport({ report: report(), output, _deps: { ...deps,
      unlinkSync: () => { throw new Error('Cleanup denied'); },
    } });
    assert.match(saved.cleanup_warning, /temporary range archive file.*Cleanup denied/);
    assert.deepEqual(readRangeArchive(output).report, report());
    assert.equal(readdirSync(directory).filter(name => name.endsWith('.tmp')).length, 1);
    const failure = join(directory, 'failure.json');
    assert.throws(() => saveRangeReport({ report: report(), output: failure, _deps: { ...deps,
      linkSync: () => { throw Object.assign(new Error('Publication denied'), { code: 'EACCES' }); },
      unlinkSync: () => { throw new Error('Cleanup denied'); },
    } }), error => error.code === 'EACCES' && /Publication denied.*Cleanup denied/.test(error.message));
    assert.equal(existsSync(failure), false);
  });

  it('rejects corrupt, unrelated and oversized archives and preserves coverage metadata', t => {
    const directory = folder(t), input = join(directory, 'range.json');
    for (const invalid of [{}, { ...archive(), kind: 'snapshot' }, { ...archive(), schema_version: 2 },
      { ...archive(), archived_at: 'yesterday' }, { ...archive(), report: {} }]) {
      writeFileSync(input, JSON.stringify(invalid));
      assert.throws(() => readRangeArchive(input));
    }
    writeFileSync(input, '{');
    assert.throws(() => readRangeArchive(input), /range archive JSON/);
    writeFileSync(input, Buffer.alloc(10 * 1024 * 1024 + 1));
    assert.throws(() => readRangeArchive(input), /10 MiB/);
    assert.throws(() => readRangeArchive(directory), /regular file/);
    writeFileSync(input, '\uFEFF' + JSON.stringify(archive()), 'utf16le');
    assert.deepEqual(readRangeArchive(input).report.coverage, report().coverage);
  });

  it('preflights before collection and keeps the original unexported behavior', async t => {
    const directory = folder(t), output = join(directory, 'range.json');
    let calls = 0;
    const command = createRangeCommand({
      range: args => { calls++; assert.deepEqual(args, { entity_id: 'drawing-1' }); return Promise.resolve(report()); },
      save: value => saveRangeReport({ ...value, _deps: deps }),
    });
    const direct = await command.handler({}, ['drawing-1']);
    assert.deepEqual(direct, report());
    assert.equal('saved_to' in direct, false);
    assert.deepEqual(readdirSync(directory), []);
    const saved = await command.handler({ output }, ['drawing-1']);
    assert.equal(saved.saved_to, output);
    assert.equal(saved.archived_at, stamp);
    assert.deepEqual(readRangeArchive(output).report, report());
    assert.equal(calls, 2);
    assert.throws(() => command.handler({ output }, ['drawing-1']), /already exists/);
    assert.equal(calls, 2);
    for (const options of [{ output: true }, { input: true }, { output: '--input' }, { input: '--output' },
      { input: output, output: join(directory, 'other.json') }, { unknown: true }]) {
      assert.throws(() => command.handler(options, []), error => error.exitCode === 1);
    }
    assert.throws(() => command.handler({ input: output }, ['drawing-1']), /cannot be combined/);
    assert.equal(calls, 2);
  });

  it('reads offline without collecting and creates no output on collection failure', async t => {
    const directory = folder(t), input = join(directory, 'range.json');
    writeFileSync(input, JSON.stringify(archive()));
    const command = createRangeCommand({ range: () => { throw new Error('Must not collect'); } });
    const result = command.handler({ input }, []);
    assert.deepEqual(result, { ...archive(), success: true, read_from: input });
    const failed = createRangeCommand({ range: async () => { throw new Error('CDP connection failed'); } });
    const output = join(directory, 'not-created.json');
    await assert.rejects(() => failed.handler({ output }, []), /CDP connection failed/);
    assert.equal(existsSync(output), false);
    assert.deepEqual(readdirSync(directory), ['range.json']);
  });

  it('uses the real CLI offline with BOM/UTF-16 input and preserves error exit codes', t => {
    const directory = folder(t), input = join(directory, "range's archive.json");
    const cli = fileURLToPath(new URL('../src/cli/index.js', import.meta.url));
    const run = args => spawnSync(process.execPath, [cli, 'range-report', ...args], { encoding: 'utf8', timeout: 15000 });
    for (const encoding of ['utf8', 'utf16le']) {
      writeFileSync(input, '\uFEFF' + JSON.stringify(archive()), encoding);
      const before = readFileSync(input);
      const result = run(['--input', input]);
      assert.equal(result.status, 0, result.stderr);
      const parsed = JSON.parse(result.stdout);
      assert.equal(parsed.success, true);
      assert.equal(parsed.kind, 'range_report');
      assert.equal(parsed.archived_at, stamp);
      assert.deepEqual(parsed.report, report());
      assert.equal(parsed.read_from, input);
      assert.deepEqual(readFileSync(input), before);
    }
    const bad = join(directory, 'cdp-connection.json');
    writeFileSync(bad, '{}');
    for (const args of [['--input', bad], ['--input'], ['--input', directory], ['--input', input, 'id'],
      ['--input', input, '--output', join(directory, 'new.json')], ['--output', input]]) {
      const result = run(args);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(JSON.parse(result.stderr).success, false);
    }
    const help = run(['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--input/);
    assert.match(help.stdout, /--output/);
    const visible = spawnSync(process.execPath, [cli, 'range', '--help'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(visible.status, 0, visible.stderr);
    assert.doesNotMatch(visible.stdout, /--input|--output/);
    assert.deepEqual(readdirSync(directory).sort(), ['cdp-connection.json', "range's archive.json"]);
  });

  it('retains connection exit 2 with --output and file exit 1 if publication fails', t => {
    const directory = folder(t);
    const router = new URL('../src/cli/router.js', import.meta.url).href;
    const commands = new URL('../src/cli/commands/range.js', import.meta.url).href;
    const script = join(directory, 'fake-range.mjs');
    const output = join(directory, 'result.json');
    const writeRunner = body => writeFileSync(script, [
      'import { register, run } from ' + JSON.stringify(router) + ';',
      'import { createRangeCommand } from ' + JSON.stringify(commands) + ';',
      body, 'await run(process.argv);',
    ].join('\n'));
    writeRunner('register("fixture-range-report", createRangeCommand({ range: async () => { throw Error("CDP connection failed"); } }));');
    let result = spawnSync(process.execPath, [script, 'fixture-range-report', '--output', output], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(existsSync(output), false);
    writeRunner('register("fixture-range-report", createRangeCommand({ range: async () => (' + JSON.stringify(report())
      + '), save: () => { throw Error("CDP-like filename storage error"); } }));');
    result = spawnSync(process.execPath, [script, 'fixture-range-report', '--output', output], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(existsSync(output), false);
    assert.deepEqual(readdirSync(directory), ['fake-range.mjs']);
  });
  it('round-trips an actual collected core report with breakout and coverage unchanged', async t => {
    const directory = folder(t), output = join(directory, 'collected.json');
    const original = await range.getRangeReport({ _deps: {
      listDrawings: async () => ({ shapes: [{ id: 'real-shape', name: 'Date and Price Range' }] }),
      getProperties: async () => ({ points: [{ time: 1000, price: 100 }, { time: 1060, price: 110 }] }),
      getState: async () => ({ success: true, symbol: 'DEMO:ES', resolution: '60' }),
      evaluate: async () => ({ first_time: 1000, last_time: 1120, inside_truncated: true,
        inside: [[1000, 100, 105, 99, 104, 10], [1060, 104, 109, 102, 108, 10]],
        after: [[1120, 108, 115, 107, 112, 5]] }),
    } });
    assert.equal(original.breakout.direction, 'above');
    saveRangeReport({ report: original, output, _deps: deps });
    assert.deepEqual(readRangeArchive(output).report, original);
  });

});

describe('range-report archive validation details', () => {
  it('explains a missing chart symbol or timeframe instead of a generic failure', () => {
    for (const patch of [{ symbol: null }, { resolution: null }, { symbol: '  ' }]) {
      assert.throws(() => saveRangeReport({ report: { ...report(), ...patch }, output: join(tmpdir(), 'never-created.json'), _deps: deps }),
        /no chart symbol or timeframe/);
    }
    assert.throws(() => saveRangeReport({ report: { ...report(), entity_id: '' }, output: join(tmpdir(), 'never-created.json'), _deps: deps }),
      /with an entity_id can be archived/);
  });

  it('requires a research_window that matches the period dates, on save and on read', t => {
    for (const research_window of [undefined, null, {}, { from_date: '1970-01-02', to_date: '1970-01-01' }, { from_date: '1970-01-01' }]) {
      const bad = { ...report(), research_window };
      assert.throws(() => saveRangeReport({ report: bad, output: join(tmpdir(), 'never-created.json'), _deps: deps }), /invalid research_window/);
    }
    const directory = folder(t), file = join(directory, 'edited.json');
    const edited = archive({ ...report(), research_window: undefined });
    writeFileSync(file, JSON.stringify(edited), 'utf8');
    assert.throws(() => readRangeArchive(file), /invalid research_window/);
  });
});
