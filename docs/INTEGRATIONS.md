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

## Troubleshooting

### TradingView is not reachable

TradingView Desktop must be started with `--remote-debugging-port=9222`; opening it normally does not enable CDP. Open a chart after starting it. From the repository root, use:

```bash
node src/cli/index.js launch
```

The equivalent MCP tool is `tv_launch`. It detects the installation and starts the executable with the remote debugging flag. By default it closes existing TradingView instances before relaunching. On Windows, it also detects MSIX/Store installations; if direct launch fails or CDP does not respond, it falls back to a package copy under `%LOCALAPPDATA%\tradingview-mcp\`.

Check connectivity from the repository root:

```bash
node src/cli/index.js status
```

This CLI health check reports the CDP connection, selected chart target, and chart API availability. Connection failures are printed as errors. If CDP connects but the chart API is unavailable, check that a chart is open and has finished loading. The default endpoint is `127.0.0.1:9222`; if you intentionally use a different endpoint, match the server's `TV_CDP_HOST` / `TV_CDP_PORT` settings (or `CDP_HOST` / `CDP_PORT`) to it.

### New tools do not appear after an upgrade

Restart the MCP server through your client after upgrading this checkout so it loads the new code and tool registrations. If the client still shows the old tool list, reconnect the integration or restart the client. Confirm that its configured server path points to the checkout you upgraded.

### Windows paths contain spaces or apostrophes

Generate the configuration for your client with `node scripts/print-mcp-config.mjs codex` (or `claude` / `opencode`) and copy its configuration body. The leading `#` heading is descriptive; omit it when pasting JSON. Keep the complete server path as one argument even when it contains spaces.

JSON requires escaped backslashes (`\\`). The generator uses double-quoted TOML basic strings for Codex and escapes backslashes and double quotes. Apostrophes are valid inside these double-quoted strings; the single-quoted TOML example above cannot represent a path containing an apostrophe. Avoid manually wrapping paths in extra shell quotes inside an argument array.

## Active chart snapshots

Use the `chart_snapshot` MCP tool or `node src/cli/index.js snapshot` to collect chart context, a quote, an OHLCV summary and indicator values in one read-only report. See [Active chart snapshots](SNAPSHOTS.md) for options, partial results and consistency limits.
