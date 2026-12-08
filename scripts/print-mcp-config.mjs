#!/usr/bin/env node
/**
 * Print ready-to-paste MCP client configuration for this server.
 *
 * Usage: node scripts/print-mcp-config.mjs [claude|codex|opencode|cursor|vscode|gemini|docker|all]
 *
 * Paths are resolved from this checkout, so the output is correct for the
 * machine it runs on. Nothing is written to any client configuration.
 */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server.js');

// TOML basic string: backslashes and double quotes must be escaped (literal strings cannot hold an apostrophe).
const tomlString = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const configs = {
  claude: {
    title: 'Claude Code / Claude Desktop (.mcp.json or claude_desktop_config.json)',
    body: JSON.stringify({ mcpServers: { tradingview: { command: 'node', args: [serverPath] } } }, null, 2),
  },
  codex: {
    title: 'Codex CLI (~/.codex/config.toml)',
    body: ['[mcp_servers.tradingview]', 'command = \'node\'', `args = [${tomlString(serverPath)}]`].join('\n'),
  },
  opencode: {
    title: 'OpenCode (opencode.json, project root or ~/.config/opencode/)',
    body: JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        mcp: { tradingview: { type: 'local', command: ['node', serverPath], enabled: true } },
      },
      null,
      2,
    ),
  },
  cursor: {
    title: 'Cursor (~/.cursor/mcp.json or .cursor/mcp.json in a project)',
    body: JSON.stringify({ mcpServers: { tradingview: { command: 'node', args: [serverPath] } } }, null, 2),
  },
  vscode: {
    title: 'VS Code / GitHub Copilot (.vscode/mcp.json in a workspace)',
    body: JSON.stringify({ servers: { tradingview: { type: 'stdio', command: 'node', args: [serverPath] } } }, null, 2),
  },
  gemini: {
    title: 'Gemini CLI (~/.gemini/settings.json or .gemini/settings.json)',
    body: JSON.stringify({ mcpServers: { tradingview: { command: 'node', args: [serverPath] } } }, null, 2),
  },
  docker: {
    title: 'Any stdio MCP client, using the local Docker image (build it first, see docs/DOCKER.md)',
    body: JSON.stringify(
      {
        mcpServers: {
          tradingview: {
            command: 'docker',
            args: ['run', '-i', '--rm', '--add-host=host.docker.internal:host-gateway', '--env', 'TV_CDP_HOST=host.docker.internal',
              '--mount', 'type=bind,source=/ABSOLUTE/PATH/tv-data,target=/data', 'tradingview-mcp:local', 'mcp'],
          },
        },
      },
      null,
      2,
    ),
  },
};

const which = (process.argv[2] || 'all').toLowerCase();
if (which !== 'all' && !configs[which]) {
  console.error(`Unknown client "${which}". Use one of: ${Object.keys(configs).join(', ')}, all`);
  process.exit(1);
}
for (const [name, c] of Object.entries(configs)) {
  if (which !== 'all' && which !== name) continue;
  console.log(`# ${c.title}\n${c.body}\n`);
}
