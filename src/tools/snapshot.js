import { z } from 'zod';
import { jsonResult } from './_format.js';
import { createSnapshot } from '../core/snapshot.js';

export function registerSnapshotTools(server, { snapshot = createSnapshot } = {}) {
  server.tool('chart_snapshot', 'Read the active chart context, quote, OHLCV summary and indicator values in one report. Read-only; rejects detected chart changes during collection. Optional section failures are reported as partial results.', {
    count: z.number().int().min(1).max(500).optional().describe('Bars included in the OHLCV summary (default 100, max 500)'),
    include_ohlcv: z.boolean().optional().describe('Include an OHLCV summary (default true)'),
    include_indicators: z.boolean().optional().describe('Include current indicator values (default true)'),
  }, async (options) => {
    try { return jsonResult(await snapshot(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
