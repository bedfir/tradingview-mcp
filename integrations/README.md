# Client integrations

The MCP server (`src/server.js`) and the `tv` CLI are client-neutral: nothing under
`src/` depends on a particular AI agent. Anything that only makes sense for one
client lives here, one folder per client.

| Folder | Contents |
|---|---|
| `claude-code/` | Skills and a sub-agent in Claude Code's file format (optional extras) |

Generic client configuration (Claude, Codex, OpenCode, Cursor, VS Code / Copilot,
Gemini CLI, Docker) is printed by `node scripts/print-mcp-config.mjs <client>` and
documented in [docs/INTEGRATIONS.md](../docs/INTEGRATIONS.md). Agent instructions
shared by every client are in [AGENTS.md](../AGENTS.md).

A new folder is added only when a client needs files of its own (not for a config
block alone). Keep client-specific wording out of `src/`, `AGENTS.md` and `docs/`.
