import { z } from 'zod';
import { jsonResult } from './_format.js';
import { summarizeSnapshots } from '../core/snapshot_timeline.js';

export function registerSnapshotTimelineTools(server) {
  server.tool('chart_snapshot_timeline', 'Summarize 2 to 100 saved chart_snapshot reports chronologically, with quote statistics, indicator value series, explicit gaps and configuration markers. Offline; never connects to TradingView.', {
    reports: z.array(z.object({}).passthrough()).min(2).max(100).describe('Complete schema-version-1 snapshot JSON reports; timestamps must be distinct'),
    max_series: z.number().int().min(1).max(500).optional().describe('Maximum indicator-field series returned (default 100, max 500); truncation is explicit'),
  }, async (options) => {
    try { return jsonResult(summarizeSnapshots(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
