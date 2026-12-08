# ChatGPT integration

For hosted ChatGPT web, use [the private Tunnel setup](WEB.md). Local Codex uses
stdio directly. Applying this patch does not activate either client.

## Local Codex: all features by default

Target: Codex CLI or a local Codex desktop/IDE client reading
`~/.codex/config.toml`. This local configuration is not a hosted ChatGPT connector:
ChatGPT web cannot launch a local stdio process itself.

From a stable installed checkout, register the server with Codex's own command:

```powershell
codex mcp add tradingview -- node "C:\PATH\tradingview-mcp\integrations\chatgpt\stdio.mjs"
```

Replace the checkout path with the actual installed path. Node and the project's
existing dependencies must be installed. This command updates Codex configuration;
it does not require editing an environment file or setting a profile variable.
Keep the checkout at that path. Open a fresh Codex conversation to load the tools.
Do not register an ephemeral review directory as the permanent installation.

The standard launcher exposes **all 95 tools: reads and writes**. It sets the full
profile itself even when the parent environment contains a different profile.
It does not change client approval settings or execute any tool during startup.
Availability of a write tool is not an instruction to change the chart or account.

For an explicitly restricted installation instead, add the option:

```powershell
codex mcp add tradingview -- node "C:\PATH\tradingview-mcp\integrations\chatgpt\stdio.mjs" --read-only
```

Use one installation mode at a time. If migrating an earlier `tradingview_read`
entry, remove that exact old entry with `codex mcp remove tradingview_read` after
the replacement succeeds. Do not remove unrelated servers or replace the entire
Codex configuration. Client filesystem permissions still apply: an agent that
cannot write the user's configuration cannot bypass that restriction. The user
can run the same registration command in their own terminal.

## Verify without changing the chart

```powershell
node integrations/chatgpt/diagnose.mjs
node integrations/chatgpt/diagnose.mjs --live
node integrations/chatgpt/diagnose.mjs --read-only
node integrations/chatgpt/diagnose.mjs --print-config
node integrations/chatgpt/diagnose.mjs --print-config --read-only
```

Default diagnostics verify the 95-tool catalogue, then invoke only local Pine
analysis. `--live` additionally reads current chart state/quote and checks that
symbol/timeframe are unchanged; it never tests writes. `--read-only` selects the
32-tool profile. `--print-config` prints a concrete native TOML entry for the
standard launcher; the optional restriction is expressed as a command argument,
with no environment table. Printing never installs or reloads a connector.

A successful SDK diagnostic is not evidence that a running Codex conversation has
loaded the tools. Verify listing from the actual client, then request chart state
and a current quote. Record separately whether results came from a diagnostic
process or an actual conversation. Never record prices, account data or tokens in
diagnostic logs or delivery state.

## Read-only option

The optional mode registers only the 32 tools classified read in
`src/tool_profiles.js`. Other names fail as unknown tools. It also restricts
`chart_snapshot` to the active pane: `panes="all"` is rejected before the handler
because it temporarily moves focus. `chart_get_state`, `data_get_study_values`,
`data_get_ohlcv` and active snapshots do not cover the whole multi-pane layout.

Classification considers optional effects: `quote_get` can switch symbols;
watchlist/strategy/Pine getters can open panels; UI evaluation/actions can mutate
state. These tools are excluded in the restricted mode. They remain available
in the standard full mode. The compatibility entry `web-stdio.mjs` still forces
read-only for installations that explicitly chose it; it never silently upgrades.

Read-only is not an offline/privacy or filesystem boundary. `pine_check` sends
complete supplied source to TradingView's remote compiler: obtain authorization
before sending private code. `pine_analyze` is the local alternative. See WEB.md
for the external service and disclosure details.

## Transport and recovery

No HTTP transport, listener, tunnel, OAuth service, plugin publication or scheduled
background agent is implemented here. The private web path uses the external
OpenAI client. `docs/specs/HTTP_TRANSPORT.md` remains a proposal.

Both integration launchers require loopback CDP (default 127.0.0.1:9222), remove
tunnel/API credentials before loading tools, and reject invalid startup arguments.
They do not change ports, firewall rules or other system settings. Never expose
CDP on wildcard/LAN/public addresses. No OpenAI key is needed for local Codex.
The generic server and Docker retain their existing configuration mechanisms;
the stricter loopback launcher is for a server running on the host itself.

Keep exact commands, blockers and verification evidence in the delivery folder's
`resume-state.json`, outside the repository. No merge or publication is performed
by the diagnostic or launcher.
