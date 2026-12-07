# TradingView Desktop compatibility notes

Findings from checking this server against a current TradingView Desktop build (December 2026).

## Works (read-only checks)

`tv_health_check`, `chart_get_state`, `layout_list`, `pane_list`, `tab_list`, `quote_get`, `watchlist_get`, `alert_list`, `tv_ui_state` (chart, panels, buttons).

## Broken: replay tools

`window.TradingViewApi._replayApi` is `null` in current builds, so every `replay_*` tool fails with
"Replay API not available at window.TradingViewApi._replayApi".

The replay controller is now loaded on demand:

```js
const { controller, createReplayWV } = await window.TradingViewApi._loadReplayController();
```

The controller does **not** expose the old method names. Observed equivalents (read-only values verified, write calls not yet tested):

| Old `_replayApi` | New controller |
| --- | --- |
| `isReplayAvailable()` | `replayAvailability()` (returns an object, shape not yet decoded) |
| `isReplayStarted()` | `isReplayStarted()` |
| `isAutoplayStarted()` | `isAutoplayStarted()` |
| `autoplayDelay()` | `autoplayDelay()` |
| `currentDate()` | `replayCurrentDate()` |
| `replayMode()` | `isReplayModeEnabled()` |
| step | `doStep()` |
| autoplay toggle | `toggleAutoplay()` |
| select date | `selectDate()`, `selectRandomDate()` |
| stop | `requestCloseReplay()`, `goToRealtime()` |
| trading (position, P&L, orders) | `tradingUIController()` (not explored) |

Porting the `replay_*` tools means mapping each call above and testing start / step / trade on a scratch layout.

## Status

`tv_ui_state` no longer reports an error for the replay section; it reports `{ api: "lazy", loaded: false }` instead.

## Layout switching and cloning (verified live, Dec 2026)

- `window.TradingViewApi.loadChartFromServer(x)` forwards `x` to `_loadChartService.loadChart(x)`, which reads `x.url`. It must receive the saved-chart **object** from `getSavedCharts`; passing an ID (as older code did) silently loads nothing. `layoutSwitch` now resolves the object (by numeric id, short url id, exact name, then partial name).
- `_saveChartService.getSaveAsController()._doCloneCurrentLayout(name)` clones the active layout without a dialog; the copy becomes active.
- There is no public delete API. `_saveLoad.backend.removeChart(shortUrlId)` posts to `charts/delete/` and needs the short id (`url`), not the numeric one (HTTP 400). It is intentionally not exposed as a tool.
