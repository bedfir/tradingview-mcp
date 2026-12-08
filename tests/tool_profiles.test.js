import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { TOOL_CLASSIFICATIONS, READ_TOOL_NAMES, READ_PROFILE_INSTRUCTIONS, resolveToolProfile, createProfiledRegistrar } from '../src/tool_profiles.js';
import { registerSnapshotTools } from '../src/tools/snapshot.js';

const definitions = [];
async function collect() {
  const functions = new Set(), url = new URL('../src/tools/', import.meta.url);
  for (const file of readdirSync(url).filter(file => !file.startsWith('_') && file.endsWith('.js')).sort()) {
    const module = await import(new URL(file, url).href);
    for (const [name, register] of Object.entries(module)) {
      if (!/^register.*Tools$/.test(name) || functions.has(register)) continue;
      functions.add(register);
      register({ tool: (...args) => definitions.push(args) });
    }
  }
}
async function connectMemory(t, profile) {
  const server = new McpServer({ name: 'profile-test', version: '1' });
  const client = new Client({ name: 'profile-client', version: '1' });
  let calls = 0;
  const registrar = createProfiledRegistrar(server, profile);
  // Register real names/descriptions/schemas, but NEVER production handlers.
  for (const [name, description, schema] of definitions) registrar.tool(name, description, schema, async () => {
    calls++; return { content: [{ type: 'text', text: '{"success":true}' }] };
  });
  registrar.assertComplete();
  t.after(async () => { await client.close(); await server.close(); });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  return { client, calls: () => calls };
}
async function unknown(client, name) {
  const outcome = await client.callTool({ name, arguments: {} }).then(result => ({ result }), error => ({ error }));
  if (outcome.error) assert.match(outcome.error.message, /unknown tool|not found/i);
  else {
    assert.equal(outcome.result.isError, true);
    assert.match(outcome.result.content.map(c => c.text || '').join(' '), /unknown tool|not found/i);
  }
}
describe('MCP tool profiles (offline)', () => {
  before(collect);
  it('classifies every actual tool exactly once with no stale or invalid entry', () => {
    const names = definitions.map(d => d[0]).sort();
    assert.equal(names.length, 95); assert.equal(new Set(names).size, 95);
    assert.deepEqual(Object.keys(TOOL_CLASSIFICATIONS).sort(), names);
    for (const value of Object.values(TOOL_CLASSIFICATIONS)) assert.ok(['read', 'chart-write', 'account-write'].includes(value));
    assert.equal(READ_TOOL_NAMES.length, 32);
  });
  it('does not classify optional writes, editor/panel getters or evaluation as read', () => {
    for (const name of ['quote_get', 'capture_screenshot', 'data_get_strategy_results', 'data_get_trades', 'data_get_equity', 'watchlist_get', 'pine_get_source', 'pine_get_errors', 'pine_get_console', 'indicator_search', 'ui_evaluate', 'ui_click', 'alerts_from_levels', 'tv_update', 'tv_launch']) {
      assert.notEqual(TOOL_CLASSIFICATIONS[name], 'read', name);
    }
    assert.equal(TOOL_CLASSIFICATIONS.chart_snapshot, 'read');
    assert.equal(TOOL_CLASSIFICATIONS.range_report, 'read');
  });
  it('preserves the write default and rejects invalid values without echoing them', () => {
    assert.equal(resolveToolProfile({}), 'write');
    assert.equal(resolveToolProfile({ TV_MCP_PROFILE: '' }), 'write');
    for (const profile of ['read', 'write']) assert.equal(resolveToolProfile({ TV_MCP_PROFILE: profile }), profile);
    for (const value of ['READ', 'invalid', 'secret-must-not-be-echoed']) {
      assert.throws(() => resolveToolProfile({ TV_MCP_PROFILE: value }), error => /must be read or write/.test(error.message) && !error.message.includes(value));
    }
  });
  it('rejects unknown/prototype names, duplicate and incomplete classifications before transport startup', () => {
    let calls = 0;
    const registrar = createProfiledRegistrar({ tool: () => calls++ }, 'read');
    for (const name of ['new_unclassified_tool', '__proto__', 'constructor']) assert.throws(() => registrar.tool(name), /Unclassified/);
    assert.equal(calls, 0);
    registrar.tool('quote_get');
    assert.equal(calls, 0, 'Non-read tools must never reach the SDK registrar');
    assert.throws(() => registrar.tool('quote_get'), /Duplicate/);
    assert.throws(() => registrar.assertComplete(), /not encountered/);
  });
  it('forwards the unchanged registration arguments in the default/write profile', () => {
    const calls = [], registrar = createProfiledRegistrar({ tool: (...args) => calls.push(args) }, 'write');
    for (const args of definitions) registrar.tool(...args);
    registrar.assertComplete();
    assert.deepEqual(calls, definitions);
  });
  it('exposes only read tools and refuses every other name as unknown over actual MCP', async t => {
    const { client, calls } = await connectMemory(t, 'read');
    const listing = await client.listTools();
    assert.deepEqual(listing.tools.map(t => t.name).sort(), [...READ_TOOL_NAMES].sort());
    for (const tool of listing.tools) {
      assert.equal(TOOL_CLASSIFICATIONS[tool.name], 'read');
      assert.equal(tool.annotations.readOnlyHint, true);
    }
    for (const [name, kind] of Object.entries(TOOL_CLASSIFICATIONS)) if (kind !== 'read') await unknown(client, name);
    assert.equal(calls(), 0, 'No handler may run for an unregistered name');
    await client.callTool({ name: 'pine_analyze', arguments: { source: 'synthetic' } });
    assert.equal(calls(), 1);
  });
  it('keeps the complete 95-tool catalogue in write mode', async t => {
    const { client } = await connectMemory(t, 'write');
    assert.equal((await client.listTools()).tools.length, 95);
  });
  it('rejects all-pane snapshots over MCP before any handler runs', async t => {
    const { client, calls } = await connectMemory(t, 'read');
    const listed = (await client.listTools()).tools.find(tool => tool.name === 'chart_snapshot');
    assert.deepEqual(listed.inputSchema.properties.panes.enum, ['active']);
    const result = await client.callTool({ name: 'chart_snapshot', arguments: { panes: 'all' } });
    assert.equal(result.isError, true);
    assert.equal(calls(), 0);
    await client.callTool({ name: 'chart_snapshot', arguments: { panes: 'active' } });
    await client.callTool({ name: 'chart_snapshot', arguments: {} });
    assert.equal(calls(), 2);
  });
  it('also blocks all-pane snapshots when the registered wrapper is called directly', async () => {
    let active = 0, all = 0, registered;
    const registrar = createProfiledRegistrar({ tool: (...args) => { registered = args; } }, 'read');
    registerSnapshotTools(registrar, {
      snapshot: async () => { active++; return { success: true }; },
      paneSnapshots: async () => { all++; return { success: true }; },
    });
    const handler = registered.at(-1);
    assert.equal((await handler({ panes: 'all' })).isError, true);
    assert.equal(active, 0); assert.equal(all, 0);
    assert.notEqual((await handler({ panes: 'active' })).isError, true);
    assert.equal(active, 1); assert.equal(all, 0);
    registerSnapshotTools(createProfiledRegistrar({ tool: (...args) => { registered = args; } }, 'write'), {
      snapshot: async () => { active++; return { success: true }; },
      paneSnapshots: async () => { all++; return { success: true }; },
    });
    assert.notEqual((await registered.at(-1)({ panes: 'all' })).isError, true);
    assert.equal(all, 1, 'The write profile must retain the existing all-pane behavior');
    assert.match(READ_PROFILE_INSTRUCTIONS, /chart_get_state, data_get_study_values, data_get_ohlcv.*active pane/);
    assert.match(READ_PROFILE_INSTRUCTIONS, /pine_check sends the complete supplied Pine source.*remote compilation/);
  });
  it('starts the real stdio server with 95 default/write tools and 32 read tools without CDP', async t => {
    for (const profile of [undefined, 'write', 'read']) {
      const env = { ...process.env, TV_CDP_HOST: 'must-not-resolve.invalid' };
      delete env.TV_MCP_PROFILE; if (profile) env.TV_MCP_PROFILE = profile;
      const client = new Client({ name: 'profile-stdio-test', version: '1' });
      const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/server.js', import.meta.url))], env, stderr: 'pipe' });
      t.after(async () => { await client.close(); await transport.close(); });
      await client.connect(transport);
      assert.equal((await client.listTools()).tools.length, profile === 'read' ? 32 : 95);
      if (profile === 'read') {
        assert.match(client.getInstructions(), /^Read profile:/);
        // Missing required argument would also prevent execution if registration regressed.
        await unknown(client, 'ui_evaluate');
      }
      await client.close(); await transport.close();
    }
  });
  it('fails real stdio startup on invalid profile without leaking its value', () => {
    const secret = 'secret-invalid-profile';
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], { input: '', encoding: 'utf8', env: { ...process.env, TV_MCP_PROFILE: secret }, timeout: 15000 });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /TV_MCP_PROFILE must be read or write/);
    assert.ok(!result.stderr.includes(secret)); assert.equal(result.stdout, '');
  });
});
