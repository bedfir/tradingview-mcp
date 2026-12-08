# Session reports

Turn saved snapshots and range archives into one Markdown journal page, offline.
No TradingView connection is used and no MCP tool is involved.

    tv session-report --output day.md snap-es-1.json snap-es-2.json range.json
    tv session-report --output day.md --title "Tuesday" --generated-at 2026-12-08T15:00:00.000Z *.json

Input files are detected by content: snapshots (from `tv snapshot --output`) and
range archives (from `tv range-report --output`). Between 1 and 100 files, 10 MiB
combined. Any unreadable, unknown or invalid file stops the command with exit code 1
and names the file; nothing is written in that case.

## What the report contains

1. Title, optional generation time, and the list of input files.
2. One section per symbol and timeframe. Snapshots show the capture window, quote
   sample count, first/last/min/max quote, net change and, when the latest capture
   carries one, its OHLCV summary (bars, open/close, high/low, change). A value that cannot be
   computed is printed as `unavailable`, never as 0.
3. A table of range archives for that section (period, zone, low/high, change, closes
   inside/above/below) and what was observed after each range.
4. A "Gaps and limits" section: missing quotes, a single quote sample, ranges that
   start before the loaded history, truncated bars, and ranges with no checked bars
   after them.

The report states what the files record. Events that coincide in time with a price
move are not shown to be its cause.

## Output file

`--output` is required and must name a new file in an existing directory. Existing
files, directories and symlinks are refused, and publication never overwrites (same
atomic hard-link mechanism as range archives). Without `--generated-at` the report
holds no clock value, so the same inputs always give identical Markdown. Text taken
from files (symbol names, titles, file names) is escaped so it cannot inject Markdown.

Stdout is a JSON summary: counts, `gap_count`, `saved_to` and `bytes`.
