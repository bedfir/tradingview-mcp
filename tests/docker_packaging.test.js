import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const compose = JSON.parse(read('docker-compose.yml'));
function included(name) {
  let allowed = true;
  for (let rule of read('.dockerignore').split(/\r?\n/)) {
    rule = rule.trim(); if (!rule || rule.startsWith('#')) continue;
    const include = rule.startsWith('!'); if (include) rule = rule.slice(1);
    let regex = '';
    for (let i = 0; i < rule.length; i++) {
      if (rule.slice(i, i + 3) === '**/') { regex += '(?:.*/)?'; i += 2; }
      else if (rule.slice(i, i + 2) === '**') { regex += '.*'; i++; }
      else if (rule[i] === '*') regex += '[^/]*';
      else regex += rule[i].replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
    }
    if (new RegExp('^' + regex.replace(/\/$/, '') + '(?:/.*)?$').test(name)) allowed = include;
  }
  return allowed;
}
describe('Docker packaging contract (no daemon)', () => {
  it('pins Node major 22, installs only locked production deps and runs non-root', () => {
    const text = read('Dockerfile');
    assert.equal((text.match(/^FROM node:22-bookworm-slim(?: AS \w+)?$/gm) || []).length, 2);
    assert.match(text, /RUN npm ci --omit=dev --ignore-scripts/);
    assert.match(text, /^USER node$/m);
    assert.match(text, /^WORKDIR \/data$/m);
    assert.match(text, /^ENTRYPOINT \["\/usr\/local\/bin\/tradingview-entrypoint"\]$/m);
    assert.match(text, /^CMD \["tv", "--help"\]$/m);
    assert.match(text, /COPY --chmod=755 docker\/entrypoint.sh/);
    assert.match(text, /chown node:node \/app\/screenshots \/data/);
    assert.doesNotMatch(text, /^\s*(EXPOSE|HEALTHCHECK|ADD)\b/m);
    const runtime = text.slice(text.lastIndexOf('FROM '));
    assert.deepEqual(runtime.match(/^COPY.*$/gm), [
      'COPY --from=dependencies /app/node_modules ./node_modules',
      'COPY package.json package-lock.json LICENSE ./',
      'COPY src/ ./src/',
      'COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/tradingview-entrypoint',
    ]);
  });
  it('excludes development files, private settings and local exports from context', () => {
    for (const name of ['package.json', 'package-lock.json', 'LICENSE', 'src/server.js', 'src/core/health.js', 'docker/entrypoint.sh']) assert.equal(included(name), true, name);
    for (const name of ['.git/config', '.env', '.env.local', 'node_modules/zod/index.js', 'tests/a.test.js', 'docs/TOOLS.md', 'screenshots/chart.png', 'data/range.json', 'exports/private.json', 'snapshots/first.json', 'session-reports/journal.md', 'anything-secret.json', 'docker/private.json', 'src/unused.test.js', 'src/__tests__/fixture.js', 'src/.env', 'src/node_modules/extra.js', 'src/private.png', 'scripts/current.pine', 'README.md']) assert.equal(included(name), false, name);
  });
  it('uses one stdin service, two data-only mounts, no privilege and no published ports', () => {
    assert.deepEqual(Object.keys(compose.services), ['tradingview']);
    const service = compose.services.tradingview;
    for (const key of ['stdin_open', 'init', 'read_only']) assert.equal(service[key], true);
    assert.equal(service.tty, false);
    assert.deepEqual(service.command, ['mcp']);
    assert.deepEqual(service.cap_drop, ['ALL']);
    assert.deepEqual(service.security_opt, ['no-new-privileges:true']);
    assert.deepEqual(service.extra_hosts, ['host.docker.internal:host-gateway']);
    assert.deepEqual(Object.keys(service.environment).sort(), ['TV_CDP_HOST', 'TV_CDP_PORT']);
    assert.equal(service.environment.TV_CDP_HOST, '${TV_CDP_HOST:-host.docker.internal}');
    assert.equal(service.environment.TV_CDP_PORT, '${TV_CDP_PORT:-9222}');
    for (const key of ['ports', 'expose', 'privileged', 'network_mode', 'devices', 'secrets', 'env_file', 'entrypoint', 'user']) assert.ok(!(key in service), key);
    assert.deepEqual(service.volumes, [
      { type: 'bind', source: '${TV_DATA_DIR:-./data}', target: '/data', bind: { create_host_path: false } },
      { type: 'volume', source: 'screenshots', target: '/app/screenshots' },
    ]);
    assert.deepEqual(compose.volumes, { screenshots: {} });
    assert.ok(!JSON.stringify(compose).includes('docker.sock'));
  });
  it('has an LF exec wrapper that preserves arguments and writes no stdout banner', () => {
    const text = read('docker/entrypoint.sh');
    assert.ok(text.startsWith('#!/bin/sh\n') && !text.includes('\r'));
    assert.match(read('.gitattributes'), /^docker\/entrypoint\.sh text eol=lf$/m);
    assert.match(text, /mcp\)[\s\S]*exec node \/app\/src\/server.js/);
    assert.match(text, /tv\)[\s\S]*exec node \/app\/src\/cli\/index.js "\$@"/);
    assert.match(text, /if \[ "\$#" -ne 0 \]/);
    for (const line of text.split('\n').filter(line => /printf|echo/.test(line))) assert.ok(line.endsWith('>&2'), line);
    assert.doesNotMatch(text, /\beval\b|\bsh -c\b|\$\*/);
  });
  it('provides parseable Docker MCP JSON, offline paths and private routing docs', () => {
    const doc = read('docs/DOCKER.md');
    const configBlock = doc.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(configBlock);
    const config = JSON.parse(configBlock[1]).mcpServers.tradingview;
    assert.equal(config.command, 'docker');
    assert.ok(config.args.includes('-i') && config.args.includes('--rm') && !config.args.includes('-t'));
    assert.equal(config.args.at(-1), 'mcp');
    for (const text of ['CDP has no authentication', 'cannot reach a service bound solely', '--network none', '38 commands, 95 tools', 'Proposed additions']) assert.ok(doc.includes(text), text);
  });
  it('initializes the real MCP stdio server with 95 tools and no CDP connection', async t => {
    const client = new Client({ name: 'docker-contract-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('../src/server.js', import.meta.url))],
      env: { ...process.env, TV_CDP_HOST: 'must-not-resolve.invalid', TV_CDP_PORT: '9222' }, stderr: 'pipe',
    });
    t.after(async () => { await client.close(); await transport.close(); });
    await client.connect(transport);
    const tools = await client.listTools();
    assert.equal(tools.tools.length, 95);
    assert.ok(tools.tools.some(tool => tool.name === 'range_archive_compare'));
  });
});
