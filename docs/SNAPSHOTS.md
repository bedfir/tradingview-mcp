# Active chart snapshots

Get the active chart context, latest quote, OHLCV summary and indicator values in a single JSON report. Snapshot collection only reads data: it does not switch symbols, change layouts, save charts, or place trades.

## CLI

Run from the checkout root with TradingView Desktop already running with CDP enabled:

```bash
node src/cli/index.js snapshot
node src/cli/index.js snapshot --count 50
node src/cli/index.js snapshot --no-indicators
node src/cli/index.js snapshot --no-ohlcv --no-indicators
node src/cli/index.js snapshot --count 50 > snapshot.json
node src/cli/index.js snapshot --count 50 --output snapshot.json
```

With the CLI installed, use `tv snapshot`. Use `snapshot --help` to see options. The bar count must be an integer from 1 to 500; the default is 100. The summary uses the bars already loaded by TradingView and may contain fewer bars than requested. It includes summary statistics and at most the last five bars, rather than a full series. Indicator values come from the existing data-window reader; an empty indicator list is valid.

Use `--output` (or `-o`) to save a new UTF-8 JSON file without shell redirection. The output parent directory must already exist. Existing files, directories and symlinks are never replaced, and an existing destination is rejected before collection. Successful stdout still contains the report, with `saved_to` naming the saved file. The file itself contains only the original snapshot report. Partial reports can also be saved; their `partial` and `errors` fields remain intact.

A value beginning with `-` is rejected so another option cannot accidentally become the output filename. For a real filename starting with a dash, pass a path such as `./-capture.json`.

Saving first writes a temporary file in the destination directory and publishes the completed file without overwriting a competing destination. This requires a filesystem supporting hard links, such as NTFS or ext4; an unsupported filesystem fails safely. A collection or publication failure leaves no destination file created by this command. A `save_warning` means the output was saved but a temporary file could not be removed. File errors use CLI exit status 1; collection connection failures retain exit status 2. The size limit is 10 MiB. The MCP capture tool does not write files.

If publication and temporary-file cleanup both fail, the error also names the leftover temporary file while preserving the original filesystem error code.

The public persistence APIs are `snapshot.saveSnapshot({ report, output })` and `snapshot.readSnapshot(path)`. Saving returns the absolute path and UTF-8 byte count. Both accept ordinary filesystem paths; they do not expand shell expressions.

## MCP

Use `chart_snapshot` with optional arguments:

```json
{
  "count": 50,
  "include_ohlcv": true,
  "include_indicators": true
}
```

### Multi-chart layouts

By default only the active pane is read. With `"panes": "all"` (CLI: `tv snapshot --panes all`) every pane of a layout such as 2x2 is read in turn. The result has `mode: "all_panes"`, the layout, `original_active_index`, `restored`, and one entry per pane with `index`, `symbol`, `resolution`, `verified`, `error` and a normal schema-version-1 `snapshot`. `verified` is true only when the chart actually read has the symbol that `pane_list` reported for that pane. A pane that fails is reported in place and the result is `partial`. Reading moves the TradingView focus between panes and then restores it; if restoring cannot be confirmed, `restored` is false with a `restore_error`. `--output` is not available with `--panes all` because a saved snapshot describes one chart; save each pane's `snapshot` object separately if you need files.

MCP booleans and numbers must use their JSON types, rather than strings. Restart your MCP server after upgrading to load the new tool.

The public JavaScript API is `snapshot.createSnapshot(options)`, available from `tradingview-mcp/core`.

## Result and error behavior

The report includes `schema_version: 1`, `started_at` and `captured_at` in UTC, the CDP target ID, chart context, and the requested data sections (`quote`, `ohlcv`, `indicators`). Target title and URL are omitted because the connection cache may contain old metadata. Disabled sections are omitted. Each included section retains the existing reader's result format.

- `success: true, partial: false`: all requested sections were read successfully.
- `success: true, partial: true`: some sections failed. Their values are `null`; `errors` maps their names to error messages. Successfully read sections remain available. CLI exit status is 0 for partial results, so check `partial` and `errors` before using the report.
- If every requested data section fails, or the chart context cannot be read, collection fails. The MCP response has `isError: true`; the CLI uses its normal error exit status (1, or 2 for connection failures).
- A detected change of chart symbol, timeframe, chart type, study membership, or CDP target invalidates the whole report. A quote with a different symbol is also rejected. Keep the chart unchanged and retry.

This is a best-effort collection over several existing read APIs, not an atomic market-data sample. The boundary checks cannot detect a chart changing and returning to the same context between checks, and they do not detect indicator input edits. Do not navigate or edit the chart while collecting. Prices and indicator values can update normally during collection; the timestamps describe the collection interval, not a shared exchange timestamp.

Wait for the chart to finish loading before collecting, especially after switching symbols. Boundary checks do not prove that the loaded bars already belong to a newly selected symbol. This case still requires verification against a live Desktop instance.

## Verification

Unit tests exercise collection, partial errors, input validation, chart-change detection, MCP formatting and CLI routing with mocked readers. No live TradingView check has been performed for this feature; verify the new tool against your running Desktop instance before relying on its reports.

## Compare saved snapshots offline

Save two captures at different times, then compare their JSON files:

```bash
node src/cli/index.js snapshot > before.json
# Collect another capture later, keeping the same symbol/timeframe/chart type.
node src/cli/index.js snapshot > after.json
node src/cli/index.js snapshot-diff before.json after.json
```

`snapshot-diff` reads local files and does not connect to TradingView. Paths with spaces or apostrophes must be passed as single command arguments, using your shell's quoting rules. The reader accepts UTF-8 (with or without a BOM) and UTF-16LE with a BOM, including files redirected by legacy Windows PowerShell. Each input must be a regular file no larger than 10 MiB.

MCP clients can use `chart_snapshot_diff` with `before` and `after` set to the complete JSON objects from two `chart_snapshot` responses, rather than file paths or text wrappers. The JavaScript API is `snapshot.compareSnapshots({ before, after })`.

Comparison requires successful schema-version-1 snapshot reports, UTC `captured_at` timestamps, matching symbol, timeframe and chart type, and chronological input order. It returns:

- Quote values before/after, the numeric difference, and percentage change relative to the absolute initial price. Percentage change is `null` when the initial price is zero.
- Differences between the OHLCV-summary metrics; these compare two summaries, not aligned individual bars. `ohlcv_window` includes each summary's `bar_count` and `period`, plus `same_bar_count` and `same_period`. When bar counts differ or are unknown, only the close-price delta is calculated; other metric deltas are `null`.
- Indicators added, removed or changed, matched by stable study ID rather than name. Membership comes from `chart.studies`; a temporarily missing data-window value is reported under `indicators.values_unavailable`, rather than as an added or removed indicator. `membership_available: false` means membership metadata was missing or contradicted available study values, so additions/removals could not be established. Matching values can still be compared. IDs are session-specific: compare captures from the same chart session for useful identity matching.
- Per-field displayed values before/after. Numeric differences are calculated for finite numbers and unformatted numeric strings (including a leading Unicode minus); formatted strings such as `1,000` or `5%` remain text with a `null` numeric difference.
- `inputs_changed: true` when a matching indicator's known input configuration changes, ignoring object-key order. Its value differences are then `null` so configuration changes are not presented as market movement. `inputs_available: false` on a changed entry means one or both configurations were unavailable; no edit is inferred. Any numeric difference in that case is an observed value difference, with configuration effects unknown.

Missing source sections are listed in `unavailable`, with `partial: true`. Missing or duplicate IDs in a provided indicator section make only that section unavailable, with an explanation under `reasons.indicators`; quote and OHLCV comparisons remain usable. Displayed values missing on only one side also set `partial: true`. Indicators with no displayed values on either side remain listed with `side: "both"` but do not by themselves make the comparison partial; drawing-only studies commonly have no data-window values. If there is no usable shared data section, comparison fails. The comparison does not make an atomic-data guarantee stronger than the original captures. Offline CLI errors exit with status 1 regardless of the input filenames.

## Build a snapshot timeline

Summarize between 2 and 100 saved reports without contacting TradingView:

```bash
node src/cli/index.js snapshot-timeline first.json second.json third.json
node src/cli/index.js snapshot-timeline --max-series 25 first.json second.json
```

Files may be supplied in any order: reports are sorted by their UTC `captured_at` timestamps. Duplicate timestamps are rejected, as are mixed symbols, timeframes or chart types. Every report must contain its CDP target ID. The existing UTF-8/UTF-16LE reader, regular-file checks and 10 MiB per-file limit apply. Offline failures exit with status 1.

Use the MCP tool `chart_snapshot_timeline` with `reports` containing complete snapshot objects and optional numeric `max_series`. The public API is `snapshot.summarizeSnapshots({ reports, max_series })`.

The result includes:

- Chronological quote points with explicit `null` values for missing quotes. The summary gives the available sample count, actual first/last quote timestamps, first/last/min/max price, net change and percentage change relative to the absolute first price. With only one available quote, net and percentage change are `null`; with no quotes, the summary is `null`.
- Indicator-field series keyed by CDP target ID, study ID and field. A series never joins same-named or same-ID studies from different targets. Each point preserves its raw displayed value and, when parseable, a numeric value. Unavailable points include a reason such as `different_target`, `not_on_chart`, `section_unavailable`, `study_values_unavailable` or `field_unavailable`.
- Timestamped markers for target switches, indicator additions/removals/renames, observed input changes and OHLCV bar-count changes. Comparisons use the last known observation for the same target, including across target switches and intervening gaps. `before_at` identifies the earlier observation, rather than claiming the exact edit time; per-target markers include `target_id`.
- Explicit `gaps` for missing sections, invalid study identities, unavailable fields, absent membership metadata and contradictions affecting a transition or a missing displayed value. Other data remains usable. A legitimate indicator addition/removal or a different target is represented as context, rather than an artificial missing-data failure.

Contradictory study IDs do not produce guessed addition/removal markers, and do not suppress valid membership markers for other studies. If an ID was observed with values while omitted from membership, a missing value at any other sample for that target is treated as unavailable data rather than trusted absence, including earlier samples. Values consistently present without membership do not create a gap by themselves. Fields belonging to the same study use its latest observed name, including fields that only appeared earlier. Both markers and gaps are ordered chronologically.

Null or omitted input configuration is unknown, rather than evidence of an edit. Input-change markers compare with the last non-null configuration for the same target and study ID, and use that observation's timestamp as `before_at`. Names are tracked independently, so a rename does not discard the last known configuration.

The default output limit is 100 indicator-field series; `max_series` must be an integer from 1 to 500. Selection is deterministic by target ID, study ID and field. `series_total`, `series_count` and `series_truncated` disclose omitted series, and truncation sets `partial: true`. Missing data and partial input reports also set this flag. If no quote or indicator values are available anywhere, the operation fails instead of returning an empty timeline.

These are observed samples, not interpolated prices or an atomic exchange feed. Indicator IDs remain session-specific even within one target: markers and gaps must be checked before interpreting a value series as continuous. Timeline tests use saved fixtures, actual CLI file reads and real MCP exchanges over an in-memory transport.

The CLI waits for JSON output to finish writing before exiting, including for large timeline results redirected into a pipe. The regression test emits more than 1 MiB; Linux CI also checks its byte count through a shell pipe.

## Review saved captures across symbols

Use the snapshot files saved by a daily brief to review several instruments in one
offline report:

    tv snapshot-review "day-1 ES.json" "day-1 NQ.json" "day-2 ES.json" "day-2 NQ.json"

Pass the actual generated filenames as separate arguments. The command accepts 1
to 100 regular JSON files; quote paths containing spaces. It uses the same UTF-8
and BOM-marked UTF-16LE reader as snapshot-diff. It does not write or change files,
start TradingView, switch charts, or contact any server.

The result groups captures by exact symbol, resolution and chart type. Different
contracts, timeframes or chart types remain separate. Input order does not matter;
groups and their quote points have deterministic order. Two captures with the same
UTC captured_at in the same group are rejected, including a file supplied twice.
Different groups can share a timestamp.

Each group includes:

- snapshot_count, from and to for all its captures.
- quote.first, last, min and max from the available captured quotes. These are
  sampled quotes, not the high/low of all price bars between captures.
- quote.net_change and change_pct between the first and last available quotes.
  Percentage change uses the absolute first price; it is null for a zero first
  price. quote.change_pct_unavailable_reason explains an unavailable percentage, including a zero starting price. A single quote has null changes rather than an invented zero return.
- coverage with the available sample count, missing quote count, actual first and
  last quote timestamps, and full_window. Missing endpoint quotes can shorten the
  comparison interval; those timestamps show the interval actually measured.
- Chronological points with null for missing quotes and explicit gaps. Prices are
  not interpolated. A group without quotes retains its context and null statistics.
- comparison_available, true when at least two quote samples yield a finite
  difference, and partial for source partial results, missing quotes or arithmetic
  overflow. A complete single capture is not partial; comparison_available is false.

The top-level group_count, comparison_count and uncompared_count make incomplete
groups visible. partial is true if any group is partial. A partial review still
returns success and CLI exit 0; check coverage before interpreting changes.
Each group's comparison uses its own observed interval. The output does not rank
instruments with different capture windows. Indicator histories and OHLCV window
comparisons remain available through snapshot-timeline and snapshot-diff.

All reports must pass the existing schema-version-1 snapshot validation and have a
non-negative integer chartType. One malformed report fails the review with CLI exit
1. Validation and duplicate errors identify the original reports[i] indices; CLI errors also name the corresponding files. Two identical copies of a capture count as a duplicate too. The input limit is 10 MiB for the combined files and for the serialized JSON
report array, checked separately; individual files retain the existing 10 MiB
reader limit.

Via MCP, call chart_snapshot_review with reports set to an array of complete
snapshot JSON objects, rather than file paths or text wrappers. It never reads
local files. The JavaScript API is snapshot.reviewSnapshots({ reports }). Restart
your MCP server after updating to register the new tool.

Tests cover grouped quote statistics, independent capture windows, missing data,
single observations, duplicate timestamps, input limits, unchanged files, CLI
encoding/error handling and real MCP exchanges over an in-memory transport.
