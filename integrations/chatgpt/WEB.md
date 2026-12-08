# Private ChatGPT web integration

Target: hosted ChatGPT, using its custom MCP plugin **Tunnel** connection.
ChatGPT web does not read `~/.codex/config.toml` or launch a local process.
The OpenAI tunnel client launches this project's stdio server on the Windows host.
No project HTTP transport is implemented. No public endpoint or CDP port forwarding
is needed. Availability and organization/workspace mapping must be checked in the
signed-in account; documentation alone does not establish access.

This integration requires the client-neutral `src/tool_profiles.js` and
profile-aware `src/server.js` shipped in the same delivery. Review them together.
The web launcher deliberately refuses startup without them.
The default server remains unchanged. The standard `stdio.mjs` launcher exposes
all 95 tools (read and write), without profile environment setup. Add
`--read-only` to explicitly restrict it to 32 read tools. The compatibility
`web-stdio.mjs` entry remains read-only. Both launchers accept only loopback CDP
hosts and remove tunnel/API credentials from their
environment before loading MCP tools. Read tools can still disclose account/chart
information: install this plugin only into the intended private workspace and
review what each requested tool returns before approving a call.

In multi-pane layouts, `chart_get_state`, `data_get_study_values`,
`data_get_ohlcv` and default `chart_snapshot` describe only the active pane.
In full mode, `chart_snapshot` with `panes:"all"` visits other panes and restores
focus. The read
profile rejects `chart_snapshot` with `panes:"all"` before its handler runs,
because that mode temporarily changes pane focus even when it restores it.
It therefore cannot be used to inspect the whole layout in this profile.

**External Pine compilation:** `pine_check` remains available as a read tool,
but it sends the complete `source` argument to TradingView's remote compiler at
`https://pine-facade.tradingview.com/pine-facade/translate_light`. This is a
disclosure of the supplied code to TradingView, even though no chart is changed.
Obtain the user's authorization before sending private/proprietary Pine code;
do not invoke it automatically during discovery, diagnostics or chart reading.
Use `pine_analyze` for local, offline static analysis. The profile does not block
outbound requests or enforce a per-call disclosure approval itself.

## Prepare locally

Keep TradingView CDP on loopback. Never expose 9222, use a public relay for CDP,
disable security checks, or publish the plugin. Use a reviewed stable checkout
with the project's existing dependencies and Node installed. No Docker is needed.

First verify locally, from that checkout:

```powershell
node --test tests/chatgpt_web.test.js
node integrations/chatgpt/diagnose.mjs
node integrations/chatgpt/diagnose.mjs --live
```

The live diagnostic reads current chart state/quote only. Its output must remain
redacted. Do not equate this local result with an actual ChatGPT web invocation.

## Provision the private connection

Use the [official secure MCP tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
and [tunnel client onboarding](https://github.com/openai/tunnel-client/blob/master/docs/onboarding.md).
Open [Platform Tunnels](https://platform.openai.com/settings/organization/tunnels)
and verify the intended organization and ChatGPT workspace. Create/reuse a tunnel
only after reviewing its access. Its runtime principal needs Tunnels Read + Use;
creation/management needs Read + Manage. Keep admin credentials out of the runtime.

Download the supported client from that page or the
[official releases](https://github.com/openai/tunnel-client/releases/latest),
verify the published checksum, and keep the extracted companion files together.
Run its `help quickstart`, `help samples` and `run --help` before setup; these
instructions were checked against Windows v0.0.22, not every future release.

Use a private environment variable or an access-restricted secret file for the
runtime key. Never paste a key into chat, command arguments, a repository file,
a screenshot or a delivery log. Do not use an admin key. The following variables
must be supplied securely in the local operator shell:

- `CONTROL_PLANE_API_KEY`: runtime credential, not an inline command literal.
- `CONTROL_PLANE_TUNNEL_ID`: complete provisioned ID, including any namespace.

The foreground command below uses the v0.0.22 argument syntax. Replace the three
paths with absolute paths. PowerShell's call operator keeps spaces in paths;
the inner double quotes belong to the stdio command parsed by tunnel-client.

```powershell
$client = 'C:\PATH\tunnel-client.exe'
$node = 'C:\Program Files\nodejs\node.exe'
$entry = 'C:\PATH\tradingview-mcp\integrations\chatgpt\stdio.mjs'
$stdio = '"' + $node + '" "' + $entry + '"'
& $client run --control-plane.api-key env:CONTROL_PLANE_API_KEY `
  --control-plane.tunnel-id $env:CONTROL_PLANE_TUNNEL_ID `
  --mcp.command $stdio --health.listen-addr 127.0.0.1:0 `
  --log.level warn
```

For the optional restricted mode, append ` --read-only` to the `$stdio` command
string before launching. No profile environment variable is required. The
standard command grants access to writes as well as reads; review the requested
plugin access for the intended private workspace. Keeping tools available does
not execute them or change approval settings.

This creates an outbound connection to OpenAI and a local-only, ephemeral health
listener belonging to tunnel-client. The project still serves MCP over stdio.
Do not enable raw HTTP logs, payload capture or remote admin UI. Keep the process
attached while testing; Ctrl+C stops it. Check `/readyz` at the loopback health URL
before plugin discovery. For a persistent supervised runtime, inspect the current
`runtimes connect --help` and `runtimes status --help`; do not improvise a hidden
background process or store credentials in generated configuration.

## Connect and verify in ChatGPT

While the tunnel is healthy, open ChatGPT's plugin/custom MCP settings. Add a
private custom MCP server with connection **Tunnel**, selecting the full tunnel
ID and correct workspace. This local stdio server has no OAuth service; select
the corresponding upstream authentication option only if the workspace's access
model permits it. The tunnel credential and workspace access remain required.
Review the exact permission grant before installation. If Tunnel is unavailable,
stop and resolve account eligibility; do not substitute a public URL for CDP.

In a new conversation, select the plugin and ask:

> Call chart_get_state, then chart_snapshot for the current chart only, with
> include_ohlcv=false and include_indicators=false. Do not switch symbol or
> timeframe, open panels, create alerts, run UI evaluation, or change anything.

Success means a real web invocation returns the current chart result, the tool
catalogue has 95 tools in standard mode. In the explicitly restricted mode it
matches `READ_TOOL_NAMES` and write names such as `chart_set_symbol` and
`ui_evaluate` are absent. Test availability by listing tools, not by executing
write actions. A healthy tunnel, SDK test or config block alone
does not prove this. Record only booleans/tool counts in delivery evidence.

## Troubleshooting and rollback

- Startup refused: confirm the reviewed profile prerequisite exists, launch
  with only the supported optional --read-only argument, and use a valid loopback host/port. Do not remove the
  guard to make an older checkout work.
- Missing Tunnel/access denied: check account eligibility, organization/workspace
  mapping and runtime Read + Use permissions in Platform. Never send keys in chat.
- Not ready: inspect local redacted status; verify the stdio paths and local
  diagnostic. Avoid sharing raw tunnel logs, UI exports or request bodies.
- Ready but no tools: verify plugin selection, tunnel ID, workspace and read
  catalogue from the actual conversation. Discovery must reach the running child.
- Stop access: stop the foreground process and remove/disable the custom plugin.
  Revoke a dedicated runtime key in Platform if retiring this integration.

No port, firewall, system service, Docker setting or active Codex configuration is
changed by this supplement. End-to-end web activation requires a signed-in account
and an explicit review of its permission grant.
