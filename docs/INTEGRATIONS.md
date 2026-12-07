# Using this server from different MCP clients

The server speaks standard MCP over stdio (`node src/server.js`), so any MCP-capable client can use it.
TradingView Desktop must be running with the debug port enabled (see `README.md`).

Generate configuration with your real checkout path:

```bash
node scripts/print-mcp-config.mjs codex      # or: claude | opencode | all
```

The script only prints; it never edits a client configuration.

## Codex CLI

Add to `~/.codex/config.toml` (or run `codex mcp add tradingview -- node <path>/src/server.js`):

```toml
[mcp_servers.tradingview]
command = 'node'
args = ['C:\path\to\tradingview-mcp\src\server.js']
```

Check with `codex mcp list`.

## OpenCode

Add to `opencode.json` in the project root or in `~/.config/opencode/`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "tradingview": {
      "type": "local",
      "command": ["node", "C:\\path\\to\\tradingview-mcp\\src\\server.js"],
      "enabled": true
    }
  }
}
```

## Claude Code / Claude Desktop

```json
{
  "mcpServers": {
    "tradingview": { "command": "node", "args": ["C:\\path\\to\\tradingview-mcp\\src\\server.js"] }
  }
}
```

## Notes

- Only one client should drive TradingView at a time; the debug port is shared.
- The CLI (`node src/cli/index.js`, installed as `tv`) exposes the same operations without any MCP client.
