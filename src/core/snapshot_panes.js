/** Snapshot every pane of a multi-chart layout. Reads only; temporarily changes the focused pane and restores it. */
import * as paneApi from './pane.js';
import { createSnapshot } from './snapshot.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function createPaneSnapshots({ count = 100, include_ohlcv = true, include_indicators = true, settle_ms = 300, _deps } = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('count must be an integer between 1 and 500');
  if (typeof include_ohlcv !== 'boolean' || typeof include_indicators !== 'boolean') {
    throw new Error('include_ohlcv and include_indicators must be booleans');
  }
  if (!Number.isInteger(settle_ms) || settle_ms < 0 || settle_ms > 5000) throw new Error('settle_ms must be an integer between 0 and 5000');
  const deps = { list: paneApi.list, focus: paneApi.focus, snapshot: createSnapshot, sleep, now: () => new Date(), ..._deps };
  const started = deps.now().toISOString();

  const layout = await deps.list();
  if (layout?.success !== true || !Array.isArray(layout.panes) || layout.panes.length < 1) {
    throw new Error('Could not list the chart panes');
  }
  const original = Number.isInteger(layout.active_index) ? layout.active_index : null;
  const single = layout.panes.length === 1;
  const options = { count, include_ohlcv, include_indicators };

  const panes = [];
  let restored = original === null ? false : true;
  let restoreError = original === null && !single ? 'The active pane could not be identified, so focus was not restored' : null;
  try {
    for (const entry of layout.panes) {
      const item = { index: entry.index, symbol: entry.symbol ?? null, resolution: entry.resolution ?? null, verified: false, snapshot: null, error: null };
      try {
        if (entry.error) throw new Error('Pane could not be read: ' + entry.error);
        // A single pane is already the active chart: no focus change is needed.
        if (!single) {
          await deps.focus({ index: entry.index });
          if (settle_ms > 0) await deps.sleep(settle_ms);
        }
        const snapshot = await deps.snapshot(options);
        item.snapshot = snapshot;
        // The listed pane must be the chart that was actually read.
        item.verified = snapshot?.chart?.symbol === entry.symbol;
        if (!item.verified) item.error = 'The focused chart (' + snapshot?.chart?.symbol + ') does not match the listed pane symbol';
      } catch (error) { item.error = String(error?.message || error); }
      panes.push(item);
    }
  } finally {
    if (!single && original !== null) {
      try {
        await deps.focus({ index: original });
        if (settle_ms > 0) await deps.sleep(settle_ms);
        const after = await deps.list();
        restored = after?.active_index === original;
        if (!restored) restoreError = 'Pane ' + original + ' is not the active pane after restoring focus';
      } catch (error) { restored = false; restoreError = String(error?.message || error); }
    }
  }
  if (panes.every((item) => item.snapshot === null)) {
    throw new Error('Could not snapshot any pane: ' + panes.map((item) => item.index + ': ' + item.error).join('; '));
  }
  return {
    success: true,
    schema_version: 1,
    mode: 'all_panes',
    partial: panes.some((item) => item.error !== null || item.snapshot?.partial === true) || !restored,
    started_at: started,
    captured_at: deps.now().toISOString(),
    layout: { code: layout.layout ?? null, name: layout.layout_name ?? null, chart_count: layout.chart_count ?? layout.panes.length },
    original_active_index: original,
    restored,
    ...(restoreError ? { restore_error: restoreError } : {}),
    pane_count: panes.length,
    panes,
  };
}
