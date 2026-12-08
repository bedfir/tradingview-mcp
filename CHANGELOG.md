# Changelog

All notable changes to this fork of `tradesdontlie/tradingview-mcp`. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **ChatGPT / Codex integration (stdio):** `integrations/chatgpt/stdio.mjs` starts the standard server with all 95 tools (no profile variable to set) and an optional `--read-only` flag that registers only the 32 read tools. It forces loopback CDP and strips inherited API keys and debug variables before the tools load. `src/tool_profiles.js` classifies every tool (a test fails if one is unclassified); in the read profile `chart_snapshot` refuses `panes: "all"` (it moves pane focus) and the instructions say that pane tools only cover the active pane and that `pine_check` sends the source to TradingView's compiler. `integrations/chatgpt/diagnose.mjs` checks the catalogue locally and prints a native Codex config, `WEB.md` documents the private-tunnel route. No HTTP transport and no live web activation: the tunnel login stays with the owner. The default server behavior (95 tools) is unchanged.

### Changed

- **Integrations folder:** the Claude Code skills and sub-agent moved from `skills/` and `agents/` to `integrations/claude-code/`, with `integrations/README.md` explaining that `src/` stays client-neutral. Added `docs/specs/HTTP_TRANSPORT.md`, a security-first proposal for an optional local HTTP transport (not implemented).
- **Client-neutral documentation and configuration:** the agent instructions moved to `AGENTS.md` (the cross-agent convention); `CLAUDE.md` is now a one-line import of it. README, `SETUP_GUIDE.md` and `docs/INTEGRATIONS.md` describe a generic stdio MCP server; `scripts/print-mcp-config.mjs` also prints Cursor, VS Code / Copilot, Gemini CLI and Docker blocks. No server, tool or CLI behavior changed (the tool-selection guide was already sent to every client as MCP `instructions`).

### Fixed

- **`tab_new` opens a tab again (#40):** the shell click used `[class*="create-new-tab"]`, which matches the click-less wrapper div before the real button, so no tab opened while the tool could report success. It now clicks `button.create-new-tab-button`, reports success only when the tab bar grew and a landing page exists, and says so when the click opened nothing.

- `data_get_study_values` (and so `chart_snapshot`) no longer returns the encoded input blob of protected indicators (about 60 KB each): long strings are replaced by an `omitted` marker with their length. Pass `verbose: true` to get the full inputs. Fixes the oversized `panes: "all"` snapshots.
- Range archives: a report without chart symbol or timeframe now fails with a clear message, and `research_window` must match the period dates (checked on save and when reading a file).
- CLI: the range report command shipped as `tv range`, which silently replaced the existing `tv range` (get or set the visible chart range, `--from` / `--to`). The report is now `tv range-report`, and `tv range` works as before. A test now fails if two CLI modules register the same command name.
- `batch_run` now restores the original symbol and timeframe when it finishes, even if an iteration fails, and reports `restored` (plus `restore_error` when the chart could not be returned).
- `batch_run` action `get_ohlcv` works again: it relied on a chart `exportData` API that recent TradingView builds no longer provide, and now reads bars the same way as `data_get_ohlcv`.

### Project

- Prepared the repository for public release: package metadata (license, repository, bugs, engines >= 20), repository URLs point to this fork, upstream MIT copyright retained with fork attribution, community files (code of conduct, issue and pull request templates).

### Added

- **Multi-pane snapshot:** `chart_snapshot` accepts `panes: "all"` (CLI `tv snapshot --panes all`) to read every pane of a multi-chart layout instead of only the active one. The focused pane is restored and reported (`restored`), each pane is verified against `pane_list`, and a failing pane makes the result partial instead of failing everything. No new tool.
- **Docker packaging:** Node 22 slim production image, non-root CLI/MCP stdio entrypoint, persistent archive/report and screenshot mounts, offline contract tests and a private host-CDP setup guide. HTTP discovery now resolves hostnames to IP literals to satisfy Chromium Host-header validation.

- **Offline session report:** `tv session-report --output FILE.md first.json [more.json ...]` writes a deterministic Markdown journal from saved snapshots and range archives: input inventory, one section per symbol and timeframe, range table, and an explicit gaps-and-limits section. It never overwrites, escapes Markdown from file text, and adds no MCP tool (still 95 tools).
- **Offline range archive comparison:** `range_archive_compare` / `tv range-compare` compares two saved reports with matching symbol/resolution, recorded metric differences, period/coverage context and explicit breakout-observation limits. No TradingView connection or file writes.

- **Range-report archives:** `tv range-report --output FILE` saves a versioned report without overwriting; `tv range-report --input FILE` reads it offline with its archive timestamp and coverage metadata. Explicit API save/read helpers share bounded atomic JSON persistence with snapshots.
- **Offline multi-symbol snapshot review:** `chart_snapshot_review` / `tv snapshot-review` groups 1 to 100 saved captures by instrument, timeframe and chart type, with sampled quote statistics, actual comparison windows, explicit gaps and single-observation handling. Input is limited to 10 MiB; no chart or network access.
- **Alerts from Pine levels:** `alerts_from_levels` (`tv alert-levels`) turns the horizontal levels drawn by Pine indicators into price alerts: closest levels first, optional `study_filter`, `max_alerts` and `within_pct`, skips levels that already have an active alert. Dry run by default; `apply` creates the alerts.
- **Range report on more drawings:** `range_report` / `tv range-report` now also accepts the Date and Price Range, Date Range and Price Range tools (not only rectangles) and returns the drawing `tool`. `other_rectangles` is renamed `other_ranges`.
- **Range report:** `range_report` (`tv range-report [ENTITY_ID]`) measures a rectangle drawn on the chart: period, zone, high/low/range, change, volume, closes inside/above/below the zone and the first close outside it afterwards, plus `research_window` dates for macro lookups. Read-only.
- **Multi-symbol brief:** `chart_brief` (`tv brief ES1! NQ1! MES1! --timeframe D`) reads
  last, change over N bars, high/low/range and optional indicator values for up to 12
  symbols and ranks them by change. The chart is moved through the symbols and always
  restored (reported as `restored`). The CLI can save one snapshot file per symbol with
  `--output-dir`, never overwriting, so the same symbol can be compared across days with
  `snapshot-diff` and `snapshot-timeline`.

## [1.1.0] - 2026-12-07

First release of this fork. Restart the MCP server in your client after upgrading
so the new tools appear.

### Added

- **Range report:** `range_report` (`tv range-report [ENTITY_ID]`) measures a rectangle drawn on the chart: period, zone, high/low/range, change, volume, closes inside/above/below the zone and the first close outside it afterwards, plus `research_window` dates for macro lookups. Read-only.
- **Layouts:** `layout_rename`, `layout_clone` ("Save as") and `layout_favorite`
  (`tv layout rename|clone|favorite`). `layout_list` now returns `id`, `url` and
  `favorite`. Layouts resolve by id, short URL id, exact name or a unique partial
  name; ambiguous matches return the candidates instead of guessing.
- **Tabs:** `tab_list` reports the symbol and layout of each tab, in tab-bar order,
  and `tab_switch` clicks the real tab and verifies the switch.
- **Snapshots:** `chart_snapshot` (`tv snapshot`) reads chart context, quote, OHLCV
  summary and indicators in one read-only report, with `--output` to export UTF-8
  JSON without ever overwriting a file. `chart_snapshot_diff` and
  `chart_snapshot_timeline` compare 2 to 100 saved captures offline.
- **Client integrations:** configuration generator for MCP clients and a
  troubleshooting section in `docs/INTEGRATIONS.md`.
- **Documentation:** `docs/WORKFLOWS.md` (futures session routine),
  `docs/SNAPSHOTS.md`, `docs/COMPATIBILITY.md`, and a generated tool catalogue,
  `docs/TOOLS.md` (90 tools), kept in sync by a test.
- **Quality:** offline tests for every tool registration and handler, parameter
  schemas and the generated catalogue; CI matrix on Ubuntu and Windows with
  Node 20 and 22; ESLint.

### Fixed

- `layout_switch` silently loaded nothing; it now loads the saved layout.
- `tab_switch` indices were unstable because TradingView reports tabs in
  most-recently-used order; tabs are now matched by identity and ordered visually.
- Boolean parameters no longer treat the text `"false"` as true (notably
  `alert_delete.delete_all`), and documented numeric bounds are enforced
  (`count` 1-500, `port` 1-65535, indices >= 0).
- `ui_state` no longer lists toast notification buttons.
- Four transitive dependency vulnerabilities (`brace-expansion`, `cross-spawn`,
  `js-yaml`, `ws`) fixed through the lockfile only.

### Changed

- Out-of-range tool parameters that were previously accepted are now rejected.

### Known limitations

- Tab reordering and layout deletion are intentionally not exposed.
- Replay tools (`replay_*`) fail on current TradingView builds because the replay API is no longer exposed; see `docs/COMPATIBILITY.md`.

## [1.0.0]

Upstream baseline from `tradesdontlie/tradingview-mcp`.