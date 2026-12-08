import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/print-mcp-config.mjs', import.meta.url));
const serverPath = fileURLToPath(new URL('../src/server.js', import.meta.url));
const run = (target, scriptPath = script) => execFileSync(process.execPath, [scriptPath, target], {
  encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'],
});
const normalize = (value) => value.replace(/\\/g, '/');
const parseConfig = (output) => JSON.parse(output.replace(/^#.*\r?\n/, ''));

function assertCodex(output, expectedPath) {
  assert.match(output, /^\[mcp_servers\.tradingview\]$/m);
  const args = output.match(/^args = \[("(?:[^"\\\r\n]|\\["\\])*")\]$/m);
  assert.ok(args, 'args must contain one double-quoted TOML basic string');
  assert.equal(JSON.parse(args[1]), expectedPath);
  assert.equal(args[1], JSON.stringify(expectedPath));
  if (expectedPath.includes('\\')) assert.ok(args[1].includes('\\\\'));
}

describe('MCP configuration generator', () => {
  it('prints parseable Claude JSON with the server path', () => {
    const config = parseConfig(run('claude'));
    assert.equal(config.mcpServers.tradingview.command, 'node');
    const path = config.mcpServers.tradingview.args[0];
    assert.equal(path, serverPath);
    assert.ok(normalize(path).endsWith('/src/server.js'));
  });

  it('prints parseable OpenCode JSON with the server path', () => {
    const config = parseConfig(run('opencode'));
    assert.equal(config.mcp.tradingview.type, 'local');
    assert.equal(config.mcp.tradingview.command[0], 'node');
    const path = config.mcp.tradingview.command[1];
    assert.equal(path, serverPath);
    assert.ok(normalize(path).endsWith('/src/server.js'));
  });

  it('prints parseable Cursor, VS Code, Gemini and Docker blocks', () => {
    for (const client of ['cursor', 'gemini']) {
      const config = parseConfig(run(client));
      assert.equal(config.mcpServers.tradingview.command, 'node', client);
      assert.equal(config.mcpServers.tradingview.args[0], serverPath, client);
    }
    const vscode = parseConfig(run('vscode')).servers.tradingview;
    assert.equal(vscode.type, 'stdio');
    assert.equal(vscode.command, 'node');
    assert.equal(vscode.args[0], serverPath);
    const docker = parseConfig(run('docker')).mcpServers.tradingview;
    assert.equal(docker.command, 'docker');
    assert.deepEqual(docker.args.slice(0, 3), ['run', '-i', '--rm']);
    assert.equal(docker.args.at(-1), 'mcp');
    assert.ok(!docker.args.includes('-t') && !docker.args.includes('-it'));
  });

  it('prints parseable JSON for every target in all mode', () => {
    const output = run('all');
    const headings = output.split(/\r?\n/).filter(line => line.startsWith('# '));
    assert.equal(headings.length, 7);
    for (const name of ['Claude', 'Codex', 'OpenCode', 'Cursor', 'VS Code', 'Gemini', 'Docker']) {
      assert.ok(headings.some(line => line.includes(name)), name);
    }
  });

  it('prints the Codex table and escapes its double-quoted TOML path', () => {
    assertCodex(run('codex'), serverPath);
  });

  it('preserves spaces and apostrophes in a checkout path', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'tv-mcp config\'s-'));
    try {
      const fixtureScript = join(fixture, 'scripts', 'print-mcp-config.mjs');
      mkdirSync(dirname(fixtureScript));
      copyFileSync(script, fixtureScript);
      const expectedPath = join(fixture, 'src', 'server.js');
      assertCodex(run('codex', fixtureScript), expectedPath);
      assert.equal(parseConfig(run('claude', fixtureScript)).mcpServers.tradingview.args[0], expectedPath);
      assert.equal(parseConfig(run('opencode', fixtureScript)).mcp.tradingview.command[1], expectedPath);
    } finally {
      assert.equal(dirname(resolve(fixture)), resolve(tmpdir()));
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('rejects an unknown target with a nonzero exit status', () => {
    assert.throws(() => run('unknown-client'), (error) => {
      assert.equal(typeof error.status, 'number');
      assert.notEqual(error.status, 0);
      assert.match(error.stderr.toString(), /Unknown client/);
      return true;
    });
  });
});
