# Range-report archives

Save a measured chart range to your journal, then inspect the same report later
without opening TradingView.

## Export a new report

    tv range-report --output "morning range.json"
    tv range-report drawing-1 --output "selected range.json"

Collection uses the existing range reader and needs TradingView with CDP enabled.
It reads the chart without changing it. The optional entity ID chooses a drawing;
without it, the most recent supported range drawing is used.

The output directory must already exist. Existing files, directories and symlinks
are refused before collection. A completed UTF-8 JSON file is published atomically
with no overwrite, including if another process creates the destination meanwhile.
The filesystem must support hard links (for example NTFS or ext4); there is no
overwriting rename fallback. Publication failure leaves no destination created by
this command.

Stdout retains the original report fields, with saved_to and archived_at added.
The archived_at timestamp records when the report was archived, not a simultaneous
exchange-data timestamp. A save_warning reports successful publication with a
temporary file that could not be removed. A failed publication retains its original
filesystem error code and includes a cleanup warning if needed.

With no --output flag, tv range-report keeps its existing behavior and writes no file.

## Read an archive offline

    tv range-report --input "morning range.json"
    tv range-report -i "selected range.json"

This mode only reads the local file. It never collects a chart, contacts TradingView,
or changes a file. It returns the saved envelope, including its original archived_at
timestamp and nested report, plus success: true and an absolute read_from path.

--input cannot be combined with --output or an entity ID. Both file options require
a nonempty path. Prefix a filename beginning with a dash with a directory, such as
./-range.json, so it is not mistaken for another option.

The envelope contains schema_version: 1, kind: "range_report", archived_at in UTC,
and the original report. Period, zone, measured values, breakout and loaded-history
coverage are preserved. In particular, bars_truncated and
range_starts_before_loaded_history are not cleared by saving or reading.

The reader validates the envelope version/type, timestamp and required report
context, metrics and coverage structure. It rejects a snapshot file, malformed JSON,
incomplete reports, a `research_window` that does not match the period dates, and nonfinite numeric statistics. Reading does not recalculate
the statistics or verify their market accuracy; this is a dated saved report.

## Limits and failures

Archives are limited to 10 MiB. Output is UTF-8 without a BOM. Reading also accepts
UTF-8 with a BOM and UTF-16LE with a BOM, including legacy PowerShell redirection.
Input must be a regular file. Missing parent directories are not created.

File, format and argument errors use CLI exit 1. Collection connection failures
retain exit 2, including with --output. A collection failure creates no archive.
MCP range_report remains read-only and does not gain any filesystem option.

## JavaScript API

The public range namespace from tradingview-mcp/core exposes:

- range.saveRangeReport({ report, output }): validates and saves the result of
  range.getRangeReport(). Returns path, bytes, archived_at and an optional
  cleanup_warning. It never mutates the report.
- range.readRangeArchive(path): reads and validates the saved envelope. It returns
  the saved metadata and nested report, without collecting data.

Tests use synthetic ranges and injected readers, actual local files, race/cleanup
failures, real CLI processes and regression tests for snapshot persistence. No live
TradingView collection is performed by these tests.
