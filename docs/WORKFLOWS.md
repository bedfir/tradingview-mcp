# Workflows: organizing a futures session with layouts and tabs

This guide shows how to combine the layout, tab and data tools into a repeatable
daily routine for futures trading (ES, NQ, MES...). It is about tooling, not
trading advice: adapt the layout names and steps to your own method.

All examples work from the CLI (`tv ...`) and as MCP tools (the tool name is the
underscore form, e.g. `layout_switch`).

## 1. Layout = one stage of the day

TradingView saves a layout per workspace (symbols, studies, drawings, panes).
A common convention is one layout per stage of the session, numbered so they sort
naturally:

| Layout | Purpose |
| --- | --- |
| `00 Macro` | Cross-asset context (indices, rates, dollar, volatility) |
| `01 PREP` | Bias and key levels for today |
| `02 EXECUTION` | The instruments you actually trade, 1 to 3 timeframes |
| `04 REVIEW` | End-of-day review |
| `05 LAB` | Research and backtests |

Tools involved:

- `layout_list` (`tv layout list`): lists saved layouts with `id`, `url`, `name` and `favorite`.
- `layout_switch` (`tv layout switch "01 PREP"`): loads a layout by exact name, short URL id or numeric id (a unique partial name also works; ambiguous matches return the candidates instead of guessing).
- `layout_rename` (`tv layout rename "New name" -l "Old name"`): renames and saves.
- `layout_clone` (`tv layout clone "Copy name" -l "Source"`): "Save as" to start a variant from a layout you like.
- `layout_favorite` (`tv layout favorite "01 PREP"`, `--remove` to unstar): stars a layout so it shows first in TradingView's own menu. Idempotent.

Tip: clone before experimenting. `layout_clone` a good layout, change the copy,
and keep the original untouched.

## 2. Tabs = parallel workspaces

With TradingView Desktop you can keep several chart tabs open, each with its own
layout (for example Macro in one tab and PREP in another).

- `tab_list` (`tv tab list`): returns each tab with `active`, `symbol`, `layout` and its position in the tab bar. Indices follow the visual tab bar order, not the order TradingView reports internally.
- `tab_switch` (`tv tab switch <index>`): activates a tab by clicking it in the tab bar, then verifies the switch.
- `tab_new` / `tab_close`: open or close a tab.

Tab reordering is not exposed: the tab bar cannot be reordered programmatically
(see `docs/COMPATIBILITY.md`). Arrange tabs by hand once; they keep their order.

## 3. A daily routine

1. **Open the context.** `tab_list`, then `tab_switch` to the Macro tab. Read it:
   `chart_get_state`, `data_get_study_values`, `quote_get`.
2. **Prepare levels.** `layout_switch "01 PREP"`, then read levels drawn by your
   Pine indicators with `data_get_pine_lines`, `data_get_pine_labels` and
   `data_get_pine_tables` (use `study_filter` to target one indicator).
3. **Mark what matters.** `draw_shape` for horizontal lines and zones, then
   `alert_create` for the levels you want to be notified about.
4. **Switch to execution.** `layout_switch "02 EXECUTION"`. Check each instrument
   with `chart_set_symbol` / `chart_set_timeframe` if needed, or compare several at once with
   `batch_run` (`action: "screenshot"` or `"get_ohlcv"`).
5. **Review.** `layout_switch "04 REVIEW"`, take a `capture_screenshot` for your
   journal, and use `draw_list` / `alert_list` to see what is still active.

## 4. Morning brief across contracts

`chart_brief` answers "what moved overnight?" in one call. It visits each symbol,
reads a compact snapshot and ranks them by change over the last N bars:

    tv brief ES1! NQ1! MES1! --timeframe D --count 2

With `--timeframe D --count 2` the change is the last daily bar against the previous
one. Add `--indicators` to include indicator values, and `--output-dir <folder>` to save
one snapshot file per symbol (new files only, never overwritten). Run it again the next
morning into the same folder, then compare a symbol across days with `tv snapshot-diff`
or `tv snapshot-timeline` (those commands refuse to mix different symbols).
For a combined offline review, pass the saved files from multiple instruments to
`tv snapshot-review first-es.json first-nq.json next-es.json next-nq.json`.
It groups by symbol/timeframe/chart type and reports quote changes over each actual
capture window, with missing quotes and single observations explicitly identified.

The brief temporarily switches your active chart and puts it back, reporting
`restored: true`. If it ever reports `restored: false`, the chart stayed on another
symbol or timeframe and `restore_error` says why. Expect roughly 15 seconds per symbol
because each chart has to finish loading. Via MCP the tool is `chart_brief`; it never
writes files.

## 5. Analyze a range you drew

Draw a Rectangle or a Date and Price Range around a consolidation, then:

```bash
tv range-report            # most recent rectangle / date-and-price range
tv range-report <entity_id>  # a specific one (ids: tv draw list)
```

The report gives the period, the zone (top, bottom, height), what price did inside it (high, low, range, change, volume, closes inside/above/below), and the first close outside the zone after it ended. It never changes the chart. `research_window` holds the UTC start and end dates: ask your assistant to look up macro events for that window (central banks, economic releases, news). Events that coincide with a range are context, not proof of cause.

Archive a measured zone for your journal with `tv range-report --output "range.json"`.
Later, `tv range-report --input "range.json"` reads that dated report entirely offline.
Compare two journal entries with `tv range-compare previous.json next.json` (or
`range_archive_compare` with archive objects). The report keeps period and coverage
differences explicit and compares recorded metrics offline.
See [range-report archives](RANGE_ARCHIVES.md) for the format, limits and comparison details.

Turn a day of saved files into one journal page with
`tv session-report --output day.md snapshot-a.json range.json` (see [session reports](SESSION_REPORTS.md)).

## 6. Alerts from your indicator levels

```bash
tv alert-levels --study "Levels" --max 5 --within 2   # dry run: lists what would be created
tv alert-levels --study "Levels" --max 5 --within 2 --apply
```

It reads the horizontal levels your Pine indicators draw, keeps the ones closest to the last price, skips levels that already have an active alert on the symbol, and creates "crossing" alerts (30-day expiry, like `alert_create`). The default is a dry run; `--apply` creates alerts in your TradingView account. Delete them with `tv alert delete`.

## 7. Safety notes

- Layout and tab tools change what is displayed and saved in your TradingView
  account. `layout_rename` and `layout_clone` save immediately.
- Deleting a saved layout is intentionally not exposed as a tool.
- Replay and trading tools act on TradingView's paper trading only when used
  inside replay; do not rely on this server for live order execution.
- After pulling a new version, restart the MCP server in your client so new tools
  appear.


## Docker and saved files

See [Docker setup](DOCKER.md) to run the same CLI and MCP stdio server without
host Node. Bind your archive/report directory to `/data`; for example,
`docker compose run --rm -T tradingview tv session-report --output session.md first.json range.json`.
Offline commands need no TradingView. Live commands reach the host through the
private CDP routes in that guide; never expose the debug listener to the LAN.
