import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cdpHttpUrl } from '../src/cdp_http.js';

async function discoveryWorker() {
  const vm = await import('node:vm');
  const assert = (await import('node:assert/strict')).default;
  const { readFileSync } = await import('node:fs');
  const { pathToFileURL, fileURLToPath } = await import('node:url');
  const { isIP } = await import('node:net');
  const { resolve } = await import('node:path');
  const calls = [], targets = [{ id: 'one', type: 'page', title: 'Synthetic', url: 'https://www.tradingview.com/chart/fixture/' }];
  const context = vm.createContext({
    process: { env: { TV_CDP_HOST: 'host.docker.internal', TV_CDP_PORT: '9322' } },
    setTimeout: fn => fn(),
    fetch: async url => {
      assert.equal(url, 'http://192.0.2.10:9322/json/list');
      calls.push(url); return { json: async () => targets };
    },
  });
  const synthetic = values => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context });
  const client = {
    Runtime: { enable: async () => {}, evaluate: async () => ({ result: { value: false } }) },
    Page: { enable: async () => {} }, DOM: { enable: async () => {} }, close: async () => {},
  };
  const mockCdp = async options => {
    assert.equal(options.host, '192.0.2.10'); assert.equal(options.port, 9322);
    assert.equal(options.target, 'one');
    assert.notEqual(options.useHostName, true, 'Keep dependency IP resolution enabled');
    return client;
  };
  const cache = new Map();
  const load = url => {
    if (!cache.has(url)) cache.set(url, new vm.SourceTextModule(readFileSync(fileURLToPath(url), 'utf8'), { context, identifier: url }));
    return cache.get(url);
  };
  const linker = async (specifier, parent) => {
    if (specifier === 'chrome-remote-interface') return synthetic({ default: mockCdp });
    if (specifier === 'node:dns/promises') return synthetic({ lookup: async host => {
      assert.equal(host, 'host.docker.internal'); return [{ address: '192.0.2.10', family: 4 }];
    } });
    if (specifier === 'node:net') return synthetic({ isIP });
    assert.ok(specifier.startsWith('.'), 'Unexpected import: ' + specifier);
    return load(new URL(specifier, parent.identifier).href);
  };
  const connection = load(pathToFileURL(resolve(process.argv[1], 'src/connection.js')).href);
  await connection.link(linker); await connection.evaluate();
  await connection.namespace.connect();
  assert.equal((await connection.namespace.getTargetInfo()).id, 'one');
  await connection.namespace.reconnectTo('one'); await connection.namespace.disconnect();
  const tab = load(pathToFileURL(resolve(process.argv[1], 'src/core/tab.js')).href);
  await tab.link(linker); await tab.evaluate();
  assert.equal((await tab.namespace.list()).tab_count, 1);
  assert.ok(calls.length >= 4);
}

describe('CDP environment and Host compatibility (offline)', () => {
  it('preserves defaults, aliases, precedence and current fallbacks without connecting', () => {
    const cases = [
      [{}, { host: '127.0.0.1', port: 9222 }],
      [{ CDP_HOST: 'legacy.invalid', CDP_PORT: '9333' }, { host: 'legacy.invalid', port: 9333 }],
      [{ TV_CDP_HOST: 'host.docker.internal', CDP_HOST: 'legacy.invalid', TV_CDP_PORT: '9444', CDP_PORT: '9333' }, { host: 'host.docker.internal', port: 9444 }],
      [{ TV_CDP_HOST: '', TV_CDP_PORT: '', CDP_HOST: 'legacy.invalid', CDP_PORT: '9333' }, { host: 'legacy.invalid', port: 9333 }],
      [{ TV_CDP_PORT: 'invalid' }, { host: '127.0.0.1', port: 9222 }],
      [{ TV_CDP_HOST: '::1', TV_CDP_PORT: '1' }, { host: '::1', port: 1 }],
    ];
    const env = { ...process.env };
    for (const key of ['TV_CDP_HOST', 'TV_CDP_PORT', 'CDP_HOST', 'CDP_PORT']) delete env[key];
    const code = 'const m=await import(' + JSON.stringify(new URL('../src/connection.js', import.meta.url).href) + ');console.log(JSON.stringify({host:m.CDP_HOST,port:m.CDP_PORT}));';
    for (const [variables, expected] of cases) {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, ...variables }, encoding: 'utf8', timeout: 20000 });
      assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), expected);
    }
  });
  it('uses a resolved IP authority for list/version requests and never DNS for IP literals', async () => {
    const hosts = [], lookup = async host => { hosts.push(host); return [{ address: '192.0.2.20' }]; };
    for (const path of ['/json/list', '/json/version']) assert.equal(await cdpHttpUrl(path, { host: 'host.docker.internal', port: 9222, lookup }), 'http://192.0.2.20:9222' + path);
    assert.deepEqual(hosts, ['host.docker.internal', 'host.docker.internal']);
    const deny = () => { throw new Error('Unexpected DNS'); };
    assert.equal(await cdpHttpUrl('/json/list', { host: '127.0.0.1', port: 9222, lookup: deny }), 'http://127.0.0.1:9222/json/list');
    assert.equal(await cdpHttpUrl('/json/list', { host: '::1', port: 9222, lookup: deny }), 'http://[::1]:9222/json/list');
    assert.equal(await cdpHttpUrl('/json/version', { host: 'gateway.invalid', port: 9444, lookup: async () => [{ address: '2001:db8::1' }] }), 'http://[2001:db8::1]:9444/json/version');
  });
  it('prefers IPv4 when a dual-stack hostname lists IPv6 first', async () => {
    const lookup = async (host, options) => {
      assert.equal(host, 'localhost'); assert.deepEqual(options, { all: true });
      return [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
    };
    assert.equal(await cdpHttpUrl('/json/list', { host: 'localhost', port: 9222, lookup }), 'http://127.0.0.1:9222/json/list');
  });
  it('propagates DNS failures and rejects invalid ports or resolved addresses', async () => {
    const error = new Error('synthetic ENOTFOUND');
    await assert.rejects(cdpHttpUrl('/json/list', { host: 'missing.invalid', port: 9222, lookup: async () => { throw error; } }), e => e === error);
    await assert.rejects(cdpHttpUrl('/json/list', { host: 'gateway.invalid', port: 9222, lookup: async () => [{ address: 'hostname.invalid' }] }), /IP address/);
    for (const port of [0, -1, 65536, 1.5, NaN, Infinity, '9222']) await assert.rejects(cdpHttpUrl('/json/list', { host: '127.0.0.1', port }), /1 to 65535/);
  });
  it('exercises actual chart, explicit-target and tab discovery with fake DNS/transports', () => {
    const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', '(' + discoveryWorker.toString() + ')()', fileURLToPath(new URL('../', import.meta.url))], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.stderr + r.stdout);
  });
  it('keeps all direct discovery requests and the version probe on the helper', () => {
    for (const name of ['connection.js', 'core/tab.js']) {
      const text = readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
      assert.ok(!text.includes('fetch(' + String.fromCharCode(96) + 'http://'));
      assert.match(text, /fetch\(await cdpHttpUrl\('\/json\/list'/);
    }
    const health = readFileSync(new URL('../src/core/health.js', import.meta.url), 'utf8');
    assert.match(health, /import \{ cdpHttpUrl \} from '\.\.\/cdp_http.js'/);
    assert.match(health, /cdpHttpUrl\('\/json\/version'/);
    assert.match(health, /http\.get\(url,/);
  });
});
