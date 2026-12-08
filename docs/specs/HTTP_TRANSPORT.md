# Spec: optional local HTTP transport (proposal, not implemented)

Status: **proposal for security review before any code.** The server speaks stdio only.

## Why

Some clients cannot launch a local stdio process and expect an MCP server reachable
over HTTP (MCP "Streamable HTTP"). Hosted ChatGPT connectors are the main example.
Supporting them means exposing a control surface for a logged-in TradingView session.

## Threat model (why this is not a simple flag)

CDP on port 9222 has no authentication. Whoever can call the MCP tools can read the
chart, change layouts, create or delete alerts, edit Pine scripts and, in replay mode,
place simulated trades. An HTTP listener that is reachable by anyone other than the
user is equivalent to handing over the TradingView session.

Risks to design against: unauthenticated access, access from other local users or
containers, DNS rebinding from a web page in the user's browser, cross-origin requests,
accidental public exposure through a tunnel or port forward, token leakage in logs,
and a client or prompt-injected content invoking write tools the user never intended.

## Requirements

1. **Opt-in only.** Separate entry point or explicit flag (`--transport http`). Default
   remains stdio. Docker image keeps stdio as its default command.
2. **Loopback bind by default** (`127.0.0.1`, optionally `::1`). Binding any other
   address requires an explicit `--bind` plus `--allow-non-loopback`, and the startup
   banner (stderr) states that CDP has no authentication. Never `0.0.0.0` by default.
3. **Mandatory bearer token.** No token, no start. Generated with 256 bits of
   randomness, written once to a file with owner-only permissions (never printed to
   logs, never accepted from the query string), compared in constant time. Rotation by
   deleting the file.
4. **DNS-rebinding protection.** Validate `Host` against an allow-list and `Origin`
   (reject browser origins by default). No CORS headers unless the user lists origins.
5. **Tool profiles.** Default profile `read`: only tools classified read-only. Profile
   `write` is explicit (`--profile write`). A classification of every tool as
   `read`, `chart-write` (reversible chart/UI changes), or `account-write` (alerts,
   saved scripts, replay trades) lives in one table; a test fails when a registered
   tool is unclassified, so new tools cannot silently become remotely callable.
6. **Limits.** Request body size cap, concurrency cap, per-token rate limit, request
   timeout. CDP errors never echo the token.
7. **Audit log.** One line per call (time, tool name, profile, success), no arguments
   that could hold secrets, written to stderr or a file the user chooses.
8. **No built-in tunnel.** The project will not ship or recommend exposing the listener
   to the Internet. Remote use is documented as the user's responsibility, with the
   risks above.

## Open questions (research before implementation)

- Hosted ChatGPT connectors need a public HTTPS URL and may require OAuth rather than a
  static bearer token. Whether and how a safe local gateway can bridge that is
  unresolved; the first version targets local HTTP clients only and does **not**
  promise ChatGPT support. Verify the current connector requirements before claiming it.
- Which MCP SDK transport class and session mode (stateless vs stateful) to use.
- Whether `ui_evaluate`-style tools belong in any remote profile (proposed: never).

## Acceptance tests (offline)

- Starts only with a token; fails with a clear message otherwise.
- Rejects wrong/missing token, non-allowed `Host`, and browser `Origin`.
- Refuses non-loopback bind without both flags.
- Every registered tool has a classification; `read` profile lists no write tool.
- Token file mode is owner-only (POSIX) and the token never appears in logs.
- Body-size and rate limits return the documented status codes.

## Out of scope

OAuth server, TLS termination, multi-user accounts, and any tunnel.
