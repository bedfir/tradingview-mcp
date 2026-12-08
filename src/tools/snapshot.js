import { z } from 'zod';
import { jsonResult } from './_format.js';
import { createSnapshot } from '../core/snapshot.js';
import { createPaneSnapshots } from '../core/snapshot_panes.js';

export function registerSnapshotTools(server, { snapshot = createSnapshot, paneSnapshots = createPaneSnapshots } = {}) {
  server.tool('chart_snapshot', 'Read the chart context, quote, OHLCV summary and indicator values in one report. Read-only: no drawing, symbol or setting is changed. By default only the active pane is read; with panes="all" every pane of a multi-chart layout is read in turn, which temporarily moves the focused pane and restores it (reported as restored). Rejects detected chart changes during collection. Optional section failures are reported as partial results.', {
    count: z.number().int().min(1).max(500).optional().describe('Bars included in the OHLCV summary (default 100, max 500)'),
    include_ohlcv: z.boolean().optional().describe('Include an OHLCV summary (default true)'),
    include_indicators: z.boolean().optional().describe('Include current indicator values (default true)'),
    panes: z.enum(['active', 'all']).optional().describe('"active" (default) reads the focused pane only; "all" reads every pane of the layout and restores the focused pane afterwards'),
  }, async ({ panes, ...options }) => {
    try { return jsonResult(await (panes === 'all' ? paneSnapshots(options) : snapshot(options))); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
