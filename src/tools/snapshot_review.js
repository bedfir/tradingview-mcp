import { z } from 'zod';
import { jsonResult } from './_format.js';
import { reviewSnapshots } from '../core/snapshot_review.js';

export function registerSnapshotReviewTools(server) {
  server.tool('chart_snapshot_review', 'Review 1 to 100 saved chart_snapshot reports across instruments. Groups by exact symbol, timeframe and chart type, with observed quote changes, coverage windows and explicit gaps. Offline; never connects to TradingView. Input limited to 10 MiB.', {
    reports: z.array(z.object({}).passthrough()).min(1).max(100).describe('Successful schema-version-1 snapshot JSON reports; timestamps must be distinct within each symbol/timeframe/chart-type group'),
  }, async options => {
    try { return jsonResult(reviewSnapshots(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}
