/**
 * CLI command tests that never need TradingView: the complete help tree,
 * argument validation that fails before any connection, the offline snapshot
 * commands end to end, and the connection-failure exit code.
 *
 * Run: node --test tests/cli_commands.test.js
 */
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli', 'index.js');

// Never let a test reach a real chart, whatever the developer's environment says.
const OFFLINE_ENV = { ...process.env, TV_CDP_PORT: '1', CDP_PORT: '1' };

function tv(args, { env = OFFLINE_ENV, timeout = 20000 } = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { encoding: 'utf8', env, timeout }, (error, stdout, stderr) => {
      resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index], index); }
  }));
  return results;
}

/** Parse the top-level help into { name, subcommands[] } entries. */
function parseCommands(helpText) {
  const commands = [];
  let inCommands = false;
  for (const line of helpText.split(/\r?\n/)) {
    if (line.startsWith('Commands:')) { inCommands = true; continue; }
    if (!inCommands) continue;
    if (!line.trim()) break;
    const match = line.match(/^ {2}(\S+)\s+.*?(?:\s{2}\[([^\]]+)\])?$/);
    if (match) commands.push({ name: match[1], subcommands: match[2] ? match[2].split(', ') : [] });
  }
  return commands;
}

function errorOf(result) {
  return JSON.parse(result.stderr.slice(result.stderr.indexOf('{')));
}

describe('CLI help tree', () => {
  let commands;
  before(async () => {
    const result = await tv(['--help']);
    assert.equal(result.exitCode, 0);
    commands = parseCommands(result.stdout);
  });

  it('lists the expected command groups', () => {
    const names = commands.map(({ name }) => name);
    for (const expected of ['status', 'layout', 'tab', 'pine', 'snapshot', 'snapshot-diff', 'snapshot-timeline', 'watchlist', 'alert']) {
      assert.ok(names.includes(expected), 'missing command: ' + expected);
    }
    assert.equal(new Set(names).size, names.length, 'duplicate command names');
    assert.deepEqual(commands.find(({ name }) => name === 'layout').subcommands.sort(), ['clone', 'favorite', 'list', 'rename', 'switch']);
    assert.deepEqual(commands.find(({ name }) => name === 'tab').subcommands.sort(), ['close', 'list', 'new', 'switch']);
  });

  it('every command answers --help with usage and exit 0', async () => {
    const results = await mapLimit(commands, 8, (command) => tv([command.name, '--help']));
    results.forEach((result, index) => {
      const { name } = commands[index];
      assert.equal(result.exitCode, 0, name + ' --help exit code');
      assert.ok(result.stdout.includes('Usage: tv ' + name), name + ' --help usage line');
    });
  });

  it('every subcommand answers --help with usage and exit 0', async () => {
    const pairs = commands.flatMap(({ name, subcommands }) => subcommands.map((sub) => [name, sub]));
    assert.ok(pairs.length >= 50, 'expected many subcommands, found ' + pairs.length);
    const results = await mapLimit(pairs, 8, ([name, sub]) => tv([name, sub, '--help']));
    results.forEach((result, index) => {
      const label = pairs[index].join(' ');
      assert.equal(result.exitCode, 0, label + ' --help exit code');
      assert.ok(result.stdout.includes('Usage: tv ' + label), label + ' --help usage line');
    });
  });

  it('rejects an unknown subcommand with exit 1', async () => {
    const result = await tv(['layout', 'nonexistent']);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Unknown subcommand: layout nonexistent/);
  });
});

describe('CLI argument validation (fails before any connection)', () => {
  const cases = [
    [['tab', 'switch'], /Index required/],
    [['layout', 'switch'], /Layout name required/],
    [['layout', 'rename'], /New name required/],
    [['layout', 'clone'], /New name required/],
    [['layout', 'favorite'], /Layout name required/],
    [['snapshot-diff', 'only-one.json'], /Usage: tv snapshot-diff/],
    [['snapshot-diff', '--unknown', 'a.json', 'b.json'], /accepts no options/],
    [['snapshot-timeline', 'only-one.json'], /Usage: tv snapshot-timeline/],
    [['snapshot-timeline', '--max-series', '0', 'a.json', 'b.json'], /between 1 and 500/],
    [['snapshot-timeline', '--max-series', '501', 'a.json', 'b.json'], /between 1 and 500/],
  ];
  for (const [args, pattern] of cases) {
    it('tv ' + args.join(' ') + ' exits 1 with a clear message', async () => {
      const result = await tv(args);
      assert.equal(result.exitCode, 1, result.stderr);
      const body = errorOf(result);
      assert.equal(body.success, false);
      assert.match(body.error, pattern);
    });
  }
});

describe('CLI offline snapshot commands (end to end)', () => {
  let directory;
  const files = [];

  function capture(minute, close) {
    return {
      schema_version: 1, success: true, partial: false,
      started_at: '2026-12-07T12:0' + minute + ':00.000Z', captured_at: '2026-12-07T12:0' + minute + ':01.000Z',
      target: { id: 'synthetic' },
      chart: { success: true, symbol: 'DEMO:TEST', resolution: '60', chartType: 1, studies: [{ id: 'ema', name: 'Demo EMA' }] },
      quote: { success: true, symbol: 'DEMO:TEST', last: close },
      ohlcv: { success: true, bar_count: 100, period: { from: 1000, to: 2000 }, open: 90, close, high: 130, low: 88, range: 42, avg_volume: 1000 },
      indicators: { success: true, study_count: 1, studies: [{ id: 'ema', name: 'Demo EMA', inputs: { length: 20 }, values: { EMA: String(close - 1) } }] },
      errors: {},
    };
  }

  before(() => {
    directory = mkdtempSync(join(tmpdir(), 'tv-cli-'));
    [[0, 100], [1, 110], [2, 120]].forEach(([minute, close], index) => {
      const path = join(directory, 'capture-' + (index + 1) + '.json');
      writeFileSync(path, JSON.stringify(capture(minute, close)));
      files.push(path);
    });
  });
  after(() => { rmSync(directory, { recursive: true, force: true }); });

  it('snapshot-diff compares two saved captures', async () => {
    const result = await tv(['snapshot-diff', files[0], files[2]]);
    assert.equal(result.exitCode, 0, result.stderr);
    const body = JSON.parse(result.stdout);
    assert.equal(body.success, true);
    assert.equal(body.symbol, 'DEMO:TEST');
    assert.deepEqual(body.quote, { before: 100, after: 120, change: 20, change_pct: 20 });
  });

  it('snapshot-timeline summarizes several captures chronologically', async () => {
    const result = await tv(['snapshot-timeline', files[2], files[0], files[1]]);
    assert.equal(result.exitCode, 0, result.stderr);
    const body = JSON.parse(result.stdout);
    assert.equal(body.success, true);
    assert.equal(body.snapshot_count, 3);
    assert.deepEqual(body.quote.points.map((point) => point.last), [100, 110, 120], 'points are chronological even when files are given out of order');
    assert.equal(body.quote.summary.net_change, 20);
  });

  it('reports an unreadable snapshot file with exit 1', async () => {
    const result = await tv(['snapshot-diff', files[0], join(directory, 'missing.json')]);
    assert.equal(result.exitCode, 1);
    assert.equal(errorOf(result).success, false);
  });
});

describe('CLI connection failure', () => {
  it('exits 2 when TradingView is not reachable', { timeout: 60000 }, async () => {
    const result = await tv(['status'], { timeout: 50000 });
    assert.equal(result.exitCode, 2, result.stderr);
    assert.match(errorOf(result).error, /CDP|connection/i);
  });
});
describe('CLI command registry', () => {
  it('registers every command name exactly once across the command modules', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const directory = new URL('../src/cli/commands/', import.meta.url);
    const seen = new Map();
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.js')).sort()) {
      const source = readFileSync(new URL(file, directory), 'utf8');
      for (const match of source.matchAll(/^register\('([^']+)'/gm)) {
        assert.ok(!seen.has(match[1]), 'Command "' + match[1] + '" is registered in both ' + seen.get(match[1]) + ' and ' + file);
        seen.set(match[1], file);
      }
    }
    assert.ok(seen.has('range') && seen.has('range-report'));
  });
});
