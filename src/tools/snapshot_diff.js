import { z } from 'zod';
import { jsonResult } from './_format.js';
import { compareSnapshots } from '../core/snapshot_diff.js';

export function registerSnapshotDiffTools(server) {
  server.tool('chart_snapshot_diff', 'Compare two saved chart_snapshot reports locally. Reports quote, OHLCV-summary and indicator-value changes; requires matching symbol, timeframe and chart type. No TradingView connection.', {
    before: z.object({}).passthrough().describe('Earlier complete schema-version-1 chart_snapshot JSON report'),
    after: z.object({}).passthrough().describe('Later complete schema-version-1 chart_snapshot JSON report'),
  }, async (options) => {
    try { return jsonResult(compareSnapshots(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
