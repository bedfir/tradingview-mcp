import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('../integrations/chatgpt/diagnose.mjs', import.meta.url));
const run = args => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30000 });
describe('Local-client integration diagnostic (offline)', () => {
  it('initializes the complete catalogue by default and only tests offline analysis', () => {
    const r = run([]); assert.equal(r.status, 0, r.stderr);
    const status = JSON.parse(r.stdout);
    assert.equal(status.success, true); assert.equal(status.profile, 'write');
    assert.equal(status.tool_count, 95); assert.equal(status.classification_matches, true);
    assert.equal(status.live_requested, false); assert.equal(status.offline_analysis, true);
    for (const key of ['symbol', 'price', 'account', 'token', 'quote', 'raw_error']) assert.ok(!(key in status));
  });
  it('prints the full-access default without environment settings or automatic installation', () => {
    const r = run(['--print-config']); assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^\[mcp_servers\.tradingview\]/);
    assert.match(r.stdout, /stdio\.mjs/);
    assert.doesNotMatch(r.stdout, /TV_MCP_PROFILE|\.env\]|--read-only/);
    assert.ok(!r.stdout.includes('bearer')); assert.ok(!r.stdout.includes('approval_mode'));
  });
  it('offers the restricted profile explicitly without environment editing', () => {
    const config = run(['--print-config', '--read-only']);
    assert.equal(config.status, 0, config.stderr);
    assert.match(config.stdout, /^\[mcp_servers\.tradingview_read\]/);
    assert.match(config.stdout, /"--read-only"/);
    assert.doesNotMatch(config.stdout, /TV_MCP_PROFILE|\.env\]/);
    const diagnostic = run(['--read-only']);
    assert.equal(diagnostic.status, 0, diagnostic.stderr);
    const result = JSON.parse(diagnostic.stdout);
    assert.equal(result.profile, 'read'); assert.equal(result.tool_count, 32);
  });
  it('rejects unknown options and prints useful help without a live call', () => {
    const bad = run(['--unknown']); assert.equal(bad.status, 1); assert.match(bad.stderr, /Usage:/);
    const help = run(['--help']); assert.equal(help.status, 0); assert.match(help.stdout, /Does not install or reload/);
  });
  it('documents the actual local client/config and excludes hosted HTTP support', () => {
    const doc = readFileSync(new URL('../integrations/chatgpt/README.md', import.meta.url), 'utf8');
    assert.match(doc, /~\/\.codex\/config\.toml/);
    assert.match(doc, /not a hosted ChatGPT connector/);
    assert.match(doc, /No HTTP transport, listener, tunnel/);
    assert.match(doc, /resume-state\.json/);
  });
});
