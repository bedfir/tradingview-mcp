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

## Tab bar (verified live, Dec 2026)

- The shell tab bar (`.tabs-container .tab`) carries the state `tab_list` needs: class `active` marks the current tab and the label reads `SYMBOLÃ¢â€“Â¼ price change%/ <layout name>`. `tab_list` parses it (`parseShellTab`) and adds `active`, `symbol`, `layout` per tab plus a top-level `active_index`, only when the shell tab count equals the CDP page-target count.
- `document.visibilityState` can report the wrong tab as visible, so `tab_switch` now clicks the shell tab and confirms via the `active` flag instead of trusting visibility.
- Reordering tabs is **not possible over CDP**: the tabs are `draggable="true"`, but neither synthetic HTML5 `DragEvent`s nor a real `Input.dispatchMouseEvent` press-move-release sequence changed their order (the press only activated the tab). No `tab_move` tool is provided.
- CDP's `/json/list` returns page targets in **most-recently-activated order**, which changes after every tab switch, so an index taken from it is unstable ("tab 1" is a different tab after each switch). `tab_list` therefore matches each target to its shell tab by layout name (position only as a fallback) and returns the tabs in the tab bar's visual order, which keeps `index` stable and equal to what the user sees. Verified live with a series of back-and-forth switches.

## Layout favorites (verified live, Dec 2026)

- `getSavedCharts` entries carry `favorite`, `url` (short id) and `image_url`. `_loadChartService._changeFavoriteState(map, id, image_url)` POSTs `/my-charts/<image_url>/change-favorite-state/` with `{favorite: bool}` and stores the state on the account; `layout_favorite` calls it with an explicit state (idempotent). `_handleFavorite` is not used: it toggles from an internal state that is only initialised once the layout dialog has been opened.
