import { z } from 'zod';
import { jsonResult } from './_format.js';
import { getRangeReport } from '../core/range.js';

export function registerRangeTools(server, { range = getRangeReport } = {}) {
  server.tool('range_report', 'Measure a range drawn on the chart: rectangle, date range, price range or date and price range (the last one, or the given entity_id): period, zone top/bottom, high/low/range, change, volume, closes inside/above/below the zone, and the first close outside the zone after it ended. Returns research_window dates to look up macro events for that period. Read-only: never changes the chart.', {
    entity_id: z.string().min(1).optional().describe('Drawing id of the range (see draw_list); default: the most recent range drawing on the chart'),
  }, async (options) => {
    try { return jsonResult(await range(options)); }
    catch (error) { return jsonResult({ success: false, error: error.message }, true); }
  });
}