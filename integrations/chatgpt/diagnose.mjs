#!/usr/bin/env node
/** Local stdio diagnostics. Does not install a connector or change application settings. */
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { READ_TOOL_NAMES, TOOL_CLASSIFICATIONS } from '../../src/tool_profiles.js';

const flags = process.argv.slice(2);
const profile = flags.includes('--read-only') ? 'read' : 'write';
if (flags.some(flag => !['--help', '--print-config', '--live', '--read-only'].includes(flag))) {
  process.stderr.write('Usage: node integrations/chatgpt/diagnose.mjs [--live | --print-config | --help] [--read-only]\n');
  process.exitCode = 1;
} else if (flags.includes('--help')) {
  process.stdout.write('Local stdio diagnostics. Default: full read/write catalogue; only read operations are tested. --read-only: optional restricted catalogue/config. --live: add state + current quote reads. --print-config: print a native Codex TOML block with no environment setup. Does not install or reload a client.\n');
} else if (flags.includes('--print-config')) {
  const block = [
    '[mcp_servers.' + (profile === 'read' ? 'tradingview_read' : 'tradingview') + ']',
    'command = ' + JSON.stringify(process.execPath),
    'args = [' + JSON.stringify(fileURLToPath(new URL('./stdio.mjs', import.meta.url))) + (profile === 'read' ? ', "--read-only"' : '') + ']',
    'startup_timeout_sec = 30',
    'tool_timeout_sec = 60',
    '',
  ].join('\n');
  process.stdout.write(block);
} else {
  const status = { transport: 'stdio', profile, initialized: false, tool_count: 0, classification_matches: false, offline_analysis: false, live_requested: flags.includes('--live') };
  let stage = 'initialize';
  const client = new Client({ name: 'local-integration-diagnostic', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./stdio.mjs', import.meta.url)), ...(profile === 'read' ? ['--read-only'] : [])],
    env: { ...process.env },
    stderr: 'pipe',
  });
  // Keep the upstream banner drained without echoing application/account information.
  transport.stderr?.on('data', () => {});
  try {
    await client.connect(transport); status.initialized = true;
    stage = 'catalogue';
    const listing = await client.listTools();
    status.tool_count = listing.tools.length;
    const names = listing.tools.map(tool => tool.name).sort();
    const expected = profile === 'read' ? READ_TOOL_NAMES : Object.keys(TOOL_CLASSIFICATIONS);
    status.classification_matches = JSON.stringify(names) === JSON.stringify([...expected].sort());
    if (!status.classification_matches) throw new Error('Invalid read catalogue');
    stage = 'offline-analysis';
    const analyzed = await client.callTool({ name: 'pine_analyze', arguments: { source: '//@version=6\nindicator("Diagnostic")\nplot(close)' } });
    status.offline_analysis = analyzed.isError !== true;
    if (!status.offline_analysis) throw new Error('Offline analysis failed');
    if (status.live_requested) {
      const host = process.env.TV_CDP_HOST || process.env.CDP_HOST || '127.0.0.1';
      if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
        stage = 'loopback-required'; throw new Error('Live check requires loopback');
      }
      const call = async (name, args = {}) => {
        const response = await client.callTool({ name, arguments: args });
        if (response.isError === true) throw new Error('Read failed');
        const result = JSON.parse(response.content[0].text);
        if (result.success !== true) throw new Error('Read failed');
        return result;
      };
      stage = 'chart-state';
      const before = await call('chart_get_state');
      stage = 'current-quote';
      const snapshot = await call('chart_snapshot', { count: 20, include_ohlcv: false, include_indicators: false });
      stage = 'chart-verification';
      const after = await call('chart_get_state');
      status.chart_read = true;
      status.quote_read = !!snapshot.quote && typeof snapshot.quote === 'object';
      status.context_unchanged = before.symbol === after.symbol && before.resolution === after.resolution;
      if (!status.quote_read || !status.context_unchanged) throw new Error('Incomplete or changed chart');
    }
    status.success = true;
  } catch {
    // Deliberately omit raw error text, arguments, URLs, tokens and account/chart payloads.
    status.success = false; status.failed_stage = stage; process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
  process.stdout.write(JSON.stringify(status, null, 2) + '\n');
}
