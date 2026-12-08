import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../integrations/chatgpt/web-stdio.mjs', import.meta.url));
const standardEntry = fileURLToPath(new URL('../integrations/chatgpt/stdio.mjs', import.meta.url));
const run = (path = entry, extra = {}) => spawnSync(process.execPath, [path, ...(extra.args || [])], {
  env: { ...process.env, TV_CDP_HOST: '127.0.0.1', CDP_HOST: '', TV_CDP_PORT: '9222', CDP_PORT: '', ...extra.env },
  encoding: 'utf8', timeout: 10000,
});

test('web launcher forces the real read catalogue despite inherited write profile', async () => {
  const { READ_TOOL_NAMES } = await import('../src/tool_profiles.js');
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry],
    env: { ...process.env, TV_MCP_PROFILE: 'write', TV_CDP_HOST: '127.0.0.1', TV_CDP_PORT: '9222' }, stderr: 'pipe' });
  transport.stderr?.resume();
  const client = new Client({ name: 'web-launcher-offline-test', version: '1' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [...READ_TOOL_NAMES].sort());
    const denied = await client.callTool({ name: 'chart_set_symbol', arguments: { symbol: 'TEST' } });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /not found|unknown/i);
    const result = await client.callTool({ name: 'pine_analyze', arguments: { source: '//@version=6\nindicator("Test")\nplot(close)' } });
    assert.notEqual(result.isError, true);
    assert.doesNotThrow(() => JSON.parse(result.content[0].text));
  } finally { await client.close(); }
});

test('standard launcher defaults to all tools and restricts only with the explicit option', async () => {
  for (const [args, count] of [[[], 95], [['--read-only'], 32]]) {
    const transport = new StdioClientTransport({ command: process.execPath, args: [standardEntry, ...args],
      env: { ...process.env, TV_MCP_PROFILE: 'read', TV_CDP_HOST: '127.0.0.1', TV_CDP_PORT: '9222' }, stderr: 'pipe' });
    transport.stderr?.resume();
    const client = new Client({ name: 'standard-launcher-offline-test', version: '1' });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assert.equal(tools.length, count);
      assert.equal(tools.some(tool => tool.name === 'chart_set_symbol'), count === 95);
      assert.deepEqual(tools.find(tool => tool.name === 'chart_snapshot').inputSchema.properties.panes.enum,
        count === 95 ? ['active', 'all'] : ['active']);
    } finally { await client.close(); }
  }
  const invalid = run(standardEntry, { args: ['--write'] });
  assert.equal(invalid.status, 1); assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /Usage:/);
});

test('web launcher rejects remote CDP hosts, invalid ports and extra arguments', () => {
  for (const extra of [ { env: { TV_CDP_HOST: '0.0.0.0' } },
    { env: { TV_CDP_HOST: 'host.docker.internal' } },
    { env: { TV_CDP_PORT: '0' } }, { env: { TV_CDP_PORT: '65536' } },
    { env: { TV_CDP_PORT: '9222/private-value' } }, { args: ['--write'] } ]) {
    const result = run(entry, extra);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /startup refused/);
    assert.doesNotMatch(result.stderr, /private-value|0\.0\.0\.0|host\.docker/);
  }
});

test('missing profile fails closed and tunnel credentials do not enter tool runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tv-web-launcher-'));
  try {
    await mkdir(join(root, 'integrations', 'chatgpt'), { recursive: true });
    await mkdir(join(root, 'src'));
    const fixture = join(root, 'integrations', 'chatgpt', 'web-stdio.mjs');
    await copyFile(entry, fixture);
    const missing = run(fixture);
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    assert.doesNotMatch(missing.stderr, /ERR_MODULE_NOT_FOUND|file:\/\//);

    await writeFile(join(root, 'src', 'tool_profiles.js'),
      'export const resolveToolProfile=()=>process.env.TV_MCP_PROFILE; export const READ_TOOL_NAMES=["test"]; export function createProfiledRegistrar(){}');
    await writeFile(join(root, 'src', 'server.js'), `
      const forbidden = ['CONTROL_PLANE_API_KEY','OPENAI_API_KEY','OPENAI_ADMIN_KEY','LOG_HTTP_RAW_UNSAFE','TV_MCP_SECRET_TEST'];
      process.stdout.write(JSON.stringify({profile:process.env.TV_MCP_PROFILE,host:process.env.TV_CDP_HOST,
        clean:forbidden.every(k=>process.env[k]===undefined), port:process.env.TV_CDP_PORT}));
    `);
    const result = run(fixture, { env: { CONTROL_PLANE_API_KEY: 'synthetic-only',
      OPENAI_API_KEY: 'synthetic-only', OPENAI_ADMIN_KEY: 'synthetic-only',
      LOG_HTTP_RAW_UNSAFE: 'true', TV_MCP_SECRET_TEST: 'synthetic-only', TV_MCP_PROFILE: 'write' } });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { profile: 'read', host: '127.0.0.1', clean: true, port: '9222' });
    const standardFixture = join(root, 'integrations', 'chatgpt', 'stdio.mjs');
    await copyFile(standardEntry, standardFixture);
    const full = run(standardFixture, { env: { CONTROL_PLANE_API_KEY: 'synthetic-only',
      OPENAI_API_KEY: 'synthetic-only', OPENAI_ADMIN_KEY: 'synthetic-only',
      LOG_HTTP_RAW_UNSAFE: 'true', TV_MCP_SECRET_TEST: 'synthetic-only', TV_MCP_PROFILE: 'read' } });
    assert.equal(full.status, 0, full.stderr);
    assert.deepEqual(JSON.parse(full.stdout), { profile: 'write', host: '127.0.0.1', clean: true, port: '9222' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
